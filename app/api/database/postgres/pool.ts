// One pg Pool per (connection, role). Read pools carry statement timeouts and
// are the only pools AI/chart/list queries ever touch. Write pools exist only
// for the CRUD service.
import { Pool, types, type PoolClient } from "pg";
import type { ConnectionConfig, DbEngine } from "@/lib/types";
import { getConnection } from "@/lib/metadata/store";
import { logAcquire, logPoolError, type QueryLogContext } from "@/lib/logger";
import {
  POSTGRES_READ_STATEMENT_TIMEOUT_MS,
  POSTGRES_WRITE_STATEMENT_TIMEOUT_MS,
  POSTGRES_IDLE_IN_TRANSACTION_TIMEOUT_MS,
  POSTGRES_CONNECT_TIMEOUT_MS,
  DB_ACQUIRE_TIMEOUT_MS,
  POOL_IDLE_TTL_MS,
} from "@/config";
import {
  poolKey,
  roleCredentials,
  type Role,
  type DbClient,
  instrument,
  acquireWithTimeout,
  CLIENT_TIMEZONE,
  type TimezoneStamped,
  bindAbort,
  once,
  type AbortOptions,
} from "../pool/pools-helper";
import { PoolRegistry } from "../pool/registry";
import { cancelPostgresBackend } from "./cancel";

// Re-exported so existing callers (crud.ts, execute.ts) keep importing the
// client-shape type from the module that hands out getClient, without also
// needing to know it's actually defined in pools-helper.ts.
export type { DbClient } from "../pool/pools-helper";

// Return timestamps as raw strings instead of JS Date objects so the
// machine's local timezone never shifts the value during parsing.
types.setTypeParser(1114, (v) => v); // timestamp without timezone
types.setTypeParser(1184, (v) => v); // timestamp with timezone
types.setTypeParser(1082, (v) => v); // date

// Idle pools are closed and forgotten rather than kept for the life of the
// process — see PoolRegistry and POOL_IDLE_TTL_MS.
const pools = new PoolRegistry<Pool>({
  idleMs: POOL_IDLE_TTL_MS,
  dispose: (pool) => void pool.end().catch(() => {}),
});

export function getPool(conn: ConnectionConfig, role: Role): Pool {
  if (role === "write" && conn.readOnly) {
    throw new Error(`Connection "${conn.name}" is read-only`);
  }
  const key = poolKey(conn.id, role);
  let pool = pools.get(key);
  if (!pool) {
    const { user, password } = roleCredentials(conn, role);
    pool = new Pool({
      host: conn.host,
      port: conn.port,
      database: conn.database,
      user,
      password,
      ssl: conn.ssl ? { rejectUnauthorized: false } : undefined,
      max: role === "read" ? 12 : 5,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: POSTGRES_CONNECT_TIMEOUT_MS,
      options: `-c statement_timeout=${role === "read" ? POSTGRES_READ_STATEMENT_TIMEOUT_MS : POSTGRES_WRITE_STATEMENT_TIMEOUT_MS} -c idle_in_transaction_session_timeout=${POSTGRES_IDLE_IN_TRANSACTION_TIMEOUT_MS}`,
    });
    pool.on("error", (err) => logPoolError({ connection: conn.name, engine: conn.engine, role }, err));
    pools.set(key, pool);
  }
  return pool;
}

// poolKey is just id:role, so a pool survives an edit to its connection's
// host/port/database/credentials — without closing it here the cached pool
// would keep serving the pre-edit config forever. Deleting a connection has
// the same problem: its pool(s) would otherwise stay open with no way to
// reach them again. Called (alongside mysql's closePools) from the
// connections API on update/delete — see close-pools.ts.
export function closePools(connectionId: string): void {
  // delete() closes the pool via the registry's dispose — no separate end()
  // here, or it would be called twice.
  for (const role of ["read", "write"] as const) {
    pools.delete(poolKey(connectionId, role));
  }
}

// Session setup for a freshly-acquired pooled connection, awaited before the
// client is ever handed to a caller. This used to run from the pool's "connect"
// event instead — but pg-pool emits that and hands the same client to the next
// waiter in the same synchronous tick without awaiting the listener, so nothing
// stopped that caller's query firing while this one was still in flight: two
// overlapping queries on one connection, which node-postgres warns about today
// and refuses outright in pg@9.
async function ensureSessionTimezone(client: PoolClient, timezone: string): Promise<void> {
  const stamped = client as unknown as TimezoneStamped;
  // Every connection gets UTC as its floor the first time we see it, so it
  // never inherits the database server's local zone.
  if (stamped[CLIENT_TIMEZONE] === undefined) {
    await client.query("SET timezone = 'UTC'");
    stamped[CLIENT_TIMEZONE] = "UTC";
  }
  // Only when it actually differs — a pooled connection is almost always handed
  // back to a request in the same zone, so in practice this fires once per
  // backend and never again. That's the per-pool cost of keying pools by zone
  // without the pool count.
  if (stamped[CLIENT_TIMEZONE] === timezone) return;
  // set_config() rather than `SET TIME ZONE`, because it takes the zone as a
  // bound parameter; SET's argument can't be parameterized, and this value
  // originates in a client cookie.
  try {
    await client.query("SELECT set_config('TimeZone', $1, false)", [timezone]);
    stamped[CLIENT_TIMEZONE] = timezone;
  } catch {
    // A zone `Intl` accepts (see lib/timezone.ts's validation) can still be one
    // this server's zoneinfo doesn't carry — legacy tzdata aliases like
    // "Asia/Calcutta" are a real example, still what some OSes report, rejected
    // by Postgres's official Docker image. Falling back to the UTC floor set
    // above beats failing the query outright over a display-only setting.
    stamped[CLIENT_TIMEZONE] = "UTC";
  }
}

// pg sets this from the server's startup message (pg/lib/client.js) but
// @types/pg doesn't declare it.
function backendPid(client: PoolClient): number | null {
  return (client as unknown as { processID?: number | null }).processID ?? null;
}

export async function getPostgresClient(
  conn: ConnectionConfig,
  role: Role,
  timezone: string,
  opts?: AbortOptions,
): Promise<DbClient> {
  const ctx: QueryLogContext = { connection: conn.name, engine: conn.engine, role };
  const pool = getPool(conn, role);
  const acquireStartedAt = performance.now();
  let client;
  try {
    client = await acquireWithTimeout(
      pool.connect(),
      DB_ACQUIRE_TIMEOUT_MS,
      `Timed out acquiring a connection from "${conn.name}" (${role}) after ${DB_ACQUIRE_TIMEOUT_MS}ms`,
      opts?.signal,
    );
  } catch (e) {
    logAcquire(ctx, performance.now() - acquireStartedAt, e);
    throw e;
  }
  logAcquire(ctx, performance.now() - acquireStartedAt);
  try {
    await ensureSessionTimezone(client, timezone);
  } catch (e) {
    // We already own this connection, and no caller has it yet to release it in
    // their finally. Without this the connection stays checked out forever, and
    // since the usual cause is a pooled connection that died on the wire, it
    // recurs until the pool has no connections left at all.
    client.release(true);
    throw e;
  }

  const dispose = once();
  // Held so release() can wait for an in-flight cancel to land before the
  // connection goes back to the pool. Without that, our query could reject,
  // the connection be handed to another request, and the late cancel kill
  // *their* query on the same backend.
  let pendingCancel: Promise<void> | null = null;
  // Cancel is per-query: once a statement settles there is nothing to cancel,
  // and firing anyway would target whatever runs next on this backend.
  let inFlight: { active: boolean } | null = null;

  const cancel = () => {
    const current = inFlight;
    if (!current?.active) return;
    const processID = backendPid(client);
    if (processID == null) {
      // No backend id (connection never completed startup) — nothing to aim a
      // cancel at, so the old socket-drop is all that's left.
      dispose(() => client.release(true));
      return;
    }
    pendingCancel = cancelPostgresBackend(conn, role, processID).catch((e) => {
      // The cancel request itself failed — pool exhausted, permissions, the
      // server gone. Fall back to dropping the socket: worse for the pool, but
      // it's the only lever left, and it must not surface as an unhandled
      // rejection on the request that was already abandoned.
      logPoolError({ connection: conn.name, engine: conn.engine, role }, e);
      dispose(() => client.release(true));
    });
  };

  return instrument(
    {
      async query(sql, params, opts) {
        const current = { active: true };
        // Before anything is marked in flight: bindAbort throws on an
        // already-aborted signal, and there is nothing to unwind yet.
        const detach = bindAbort(opts?.signal, cancel);
        inFlight = current;
        try {
          const res = await client.query(sql, params);
          return {
            rows: res.rows,
            rowCount: res.rowCount ?? 0,
            fields: res.fields.map((f) => ({ name: f.name, dataTypeID: f.dataTypeID })),
          };
        } finally {
          current.active = false;
          detach();
        }
      },
      release() {
        dispose(() => {
          if (pendingCancel) void pendingCancel.finally(() => client.release());
          else client.release();
        });
      },
      cancel,
      async beginTransaction() {
        await client.query("BEGIN");
      },
      async commit() {
        await client.query("COMMIT");
      },
      async rollback() {
        await client.query("ROLLBACK");
      },
    },
    ctx,
  );
}

export function getPoolByName(connectionName: string, role: Role): { conn: ConnectionConfig; pool: Pool } {
  const conn = getConnection(connectionName);
  if (!conn) throw new Error(`Unknown connection: ${connectionName}`);
  return { conn, pool: getPool(conn, role) };
}

export function connectionUri(conn: ConnectionConfig, role: Role): string {
  if (role === "write" && conn.readOnly) {
    throw new Error(`Connection "${conn.name}" is read-only`);
  }
  const user = role === "read" ? conn.readUser : conn.writeUser || conn.readUser;
  const pass = role === "read" ? conn.readPassword : (conn.writePassword ?? conn.readPassword);
  if (conn.engine === "mysql") {
    return `host=${conn.host} port=${conn.port} user=${user} password=${pass ?? ""} db=${conn.database}`;
  }
  const ssl = conn.ssl ? "?sslmode=require" : "";
  return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(pass ?? "")}@${conn.host}:${conn.port}/${encodeURIComponent(conn.database)}${ssl}`;
}

interface ProbeConfig {
  engine: DbEngine;
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl: boolean;
  // Free-form Mongo driver options (authSource/directConnection/…). Ignored by
  // the relational probes.
  options?: string | null;
}

// One-off connectivity probe that does NOT touch the pool cache — used by the
// "Test connection" button and the connection-list status. Returns null on
// success or the error message. Dispatches by engine.
export async function probeCredentials(cfg: ProbeConfig): Promise<string | null> {
  if (cfg.engine === "mysql") return probeMysql(cfg);
  if (cfg.engine === "mongo") {
    const { probeMongo } = await import("@/app/api/database/mongo/client");
    return probeMongo(cfg);
  }
  return probePostgres(cfg);
}

async function probePostgres(cfg: ProbeConfig): Promise<string | null> {
  const pool = new Pool({
    host: cfg.host,
    port: cfg.port,
    database: cfg.database,
    user: cfg.user,
    password: cfg.password,
    ssl: cfg.ssl ? { rejectUnauthorized: false } : undefined,
    max: 1,
    connectionTimeoutMillis: 7_000,
    options: "-c statement_timeout=7000",
  });
  try {
    await pool.query("SELECT 1");
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  } finally {
    await pool.end().catch(() => {});
  }
}

async function probeMysql(cfg: ProbeConfig): Promise<string | null> {
  // Lazy-load the driver so the module graph only pulls in mysql2 when a MySQL
  // connection is actually probed.
  const mysql = await import("mysql2/promise");
  let conn: Awaited<ReturnType<typeof mysql.createConnection>> | null = null;
  try {
    conn = await mysql.createConnection({
      host: cfg.host,
      port: cfg.port,
      database: cfg.database,
      user: cfg.user,
      password: cfg.password,
      ssl: cfg.ssl ? { rejectUnauthorized: false } : undefined,
      connectTimeout: 7_000,
    });
    await conn.query("SELECT 1");
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  } finally {
    if (conn) await conn.end().catch(() => {});
  }
}

export async function testConnection(conn: ConnectionConfig): Promise<{ read: string | null; write: string | null }> {
  const base = {
    engine: conn.engine,
    host: conn.host,
    port: conn.port,
    database: conn.database,
    ssl: conn.ssl,
    options: conn.options,
  };
  const read = await probeCredentials({ ...base, user: conn.readUser, password: conn.readPassword });
  let write: string | null = null;
  if (!conn.readOnly) {
    const wUser = conn.writeUser || conn.readUser;
    const wPass = conn.writePassword ?? conn.readPassword;
    write = await probeCredentials({ ...base, user: wUser, password: wPass ?? "" });
  }
  return { read, write };
}

export async function discoverDatabases(cfg: {
  engine: DbEngine;
  host: string;
  port: number;
  database: string;
  user: string;
  password?: string;
  ssl: boolean;
  options?: string | null;
}): Promise<string[]> {
  if (cfg.engine === "mysql") {
    const mysql = await import("mysql2/promise");
    let conn: any = null;
    try {
      conn = await mysql.createConnection({
        host: cfg.host,
        port: cfg.port,
        database: cfg.database || undefined,
        user: cfg.user,
        password: cfg.password || "",
        ssl: cfg.ssl ? { rejectUnauthorized: false } : undefined,
        connectTimeout: 7_000,
      });
      const [rows] = await conn.query(
        "SELECT schema_name AS name FROM information_schema.schemata WHERE schema_name NOT IN ('information_schema', 'mysql', 'performance_schema', 'sys') ORDER BY 1",
      );
      return (rows as { name: string }[]).map((r) => r.name);
    } catch {
      return [];
    } finally {
      if (conn) await conn.end().catch(() => {});
    }
  }

  if (cfg.engine === "mongo") {
    const { discoverMongoDatabases } = await import("@/app/api/database/mongo/client");
    return discoverMongoDatabases({
      host: cfg.host,
      port: cfg.port,
      database: cfg.database,
      user: cfg.user,
      password: cfg.password,
      ssl: cfg.ssl,
      options: cfg.options,
    });
  }

  if (cfg.engine === "postgres") {
    const pool = new Pool({
      host: cfg.host,
      port: cfg.port,
      database: cfg.database || "postgres",
      user: cfg.user,
      password: cfg.password || "",
      ssl: cfg.ssl ? { rejectUnauthorized: false } : undefined,
      max: 1,
      connectionTimeoutMillis: 7_000,
      options: "-c statement_timeout=7000",
    });
    try {
      const res = await pool.query(
        "SELECT datname AS name FROM pg_database WHERE datallowconn = true AND NOT datistemplate ORDER BY 1",
      );
      return res.rows.map((r: any) => String(r.name));
    } catch {
      return [];
    } finally {
      await pool.end().catch(() => {});
    }
  }

  return [];
}
