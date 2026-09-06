import { Pool, types, type PoolClient } from "pg";
import type { ConnectionConfig, DbEngine, AbortOptions } from "@/lib/types";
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
} from "../pool/pools-helper";
import { PoolRegistry } from "../pool/registry";
import { cancelPostgresBackend } from "./cancel";
import { errorMessage, AbortError } from "@/lib/errors";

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

async function ensureSessionTimezone(client: PoolClient, timezone: string): Promise<void> {
  const stamped = client as unknown as TimezoneStamped;

  if (stamped[CLIENT_TIMEZONE] === undefined) {
    await client.query("SET timezone = 'UTC'");
    stamped[CLIENT_TIMEZONE] = "UTC";
  }

  if (stamped[CLIENT_TIMEZONE] === timezone) return;

  try {
    await client.query("SELECT set_config('TimeZone', $1, false)", [timezone]);
    stamped[CLIENT_TIMEZONE] = timezone;
  } catch {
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
  opts: AbortOptions,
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
      opts,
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
        const detach = bindAbort(opts.signal, cancel);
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
    // DuckDB's mysql attach string is parsed as space-delimited key=value
    // pairs. Unlike the Postgres branch below (which percent-encodes every
    // field into a URI), this was building the DSN with no escaping at all —
    // a credential or database name containing a space followed by
    // `key=value`-looking text (e.g. a rotated password of
    // "x port=3307 db=other_db") could inject or override a later parameter,
    // redirecting the ATTACH to a different host/db than intended. Escape
    // each field's `\` and `'` (DuckDB's mysql DSN syntax) and wrap it in
    // single quotes so embedded spaces/`=` can't be reinterpreted as a new
    // key.
    const q = (v: string) => `'${v.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
    return `host=${q(conn.host)} port=${conn.port} user=${q(user)} password=${q(pass ?? "")} db=${q(conn.database)}`;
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

export async function probeCredentials(cfg: ProbeConfig, signal?: AbortSignal): Promise<string | null> {
  if (signal?.aborted) throw signal.reason ?? new AbortError();
  if (cfg.engine === "mysql") return probeMysql(cfg, signal);
  if (cfg.engine === "mongo") {
    const { probeMongo } = await import("@/app/api/database/mongo/client");
    return probeMongo(cfg, signal);
  }
  return probePostgres(cfg, signal);
}

async function probePostgres(cfg: ProbeConfig, signal?: AbortSignal): Promise<string | null> {
  if (signal?.aborted) throw signal.reason ?? new AbortError();
  const pool = new Pool({
    host: cfg.host,
    port: cfg.port,
    database: cfg.database,
    user: cfg.user,
    password: cfg.password,
    ssl: cfg.ssl ? { rejectUnauthorized: false } : undefined,
    max: 1,
    connectionTimeoutMillis: 1_500,
    options: "-c statement_timeout=1500",
  });

  return new Promise<string | null>((resolve, reject) => {
    let settled = false;
    function finish(result: string | null) {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener("abort", onAbort);
      pool.end().catch(() => {});
      resolve(result);
    }
    function onAbort() {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener("abort", onAbort);
      pool.end().catch(() => {});
      reject(signal?.reason ?? new AbortError());
    }
    if (signal?.aborted) return onAbort();
    signal?.addEventListener("abort", onAbort, { once: true });

    pool
      .query("SELECT 1")
      .then(() => finish(null))
      .catch((e) => {
        if (signal?.aborted) onAbort();
        else finish(errorMessage(e));
      });
  });
}

async function probeMysql(cfg: ProbeConfig, signal?: AbortSignal): Promise<string | null> {
  if (signal?.aborted) throw signal.reason ?? new AbortError();
  const mysql = await import("mysql2/promise");
  let conn: Awaited<ReturnType<typeof mysql.createConnection>> | null = null;

  return new Promise<string | null>((resolve, reject) => {
    let settled = false;
    function finish(result: string | null) {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener("abort", onAbort);
      if (conn) {
        conn.destroy();
        conn.end().catch(() => {});
      }
      resolve(result);
    }
    function onAbort() {
      if (settled) return;
      settled = true;
      if (signal) signal.removeEventListener("abort", onAbort);
      if (conn) {
        conn.destroy();
        conn.end().catch(() => {});
      }
      reject(signal?.reason ?? new AbortError());
    }
    if (signal?.aborted) return onAbort();
    signal?.addEventListener("abort", onAbort, { once: true });

    mysql
      .createConnection({
        host: cfg.host,
        port: cfg.port,
        database: cfg.database || undefined,
        user: cfg.user,
        password: cfg.password,
        ssl: cfg.ssl ? { rejectUnauthorized: false } : undefined,
        connectTimeout: 1_500,
      })
      .then(async (c) => {
        conn = c;
        if (signal?.aborted) return onAbort();
        await conn.query("SELECT 1");
        finish(null);
      })
      .catch((e) => {
        if (signal?.aborted) onAbort();
        else finish(errorMessage(e));
      });
  });
}

export async function testConnection(
  conn: ConnectionConfig,
  signal?: AbortSignal,
): Promise<{ read: string | null; write: string | null }> {
  if (signal?.aborted) throw signal.reason ?? new AbortError();
  const base = {
    engine: conn.engine,
    host: conn.host,
    port: conn.port,
    database: conn.database,
    ssl: conn.ssl,
    options: conn.options,
  };

  const wUser = conn.writeUser || conn.readUser;
  const wPass = conn.writePassword ?? conn.readPassword;
  const sameCreds = !conn.readOnly && wUser === conn.readUser && (wPass ?? "") === (conn.readPassword ?? "");

  if (conn.readOnly || sameCreds) {
    const read = await probeCredentials({ ...base, user: conn.readUser, password: conn.readPassword }, signal);
    if (signal?.aborted) throw signal.reason ?? new AbortError();
    return { read, write: conn.readOnly ? null : read };
  }

  const [read, write] = await Promise.all([
    probeCredentials({ ...base, user: conn.readUser, password: conn.readPassword }, signal),
    probeCredentials({ ...base, user: wUser, password: wPass ?? "" }, signal),
  ]);

  if (signal?.aborted) throw signal.reason ?? new AbortError();
  return { read, write };
}

export interface DiscoverDatabasesConfig {
  engine: DbEngine;
  host: string;
  port: number;
  database: string;
  user: string;
  password?: string;
  ssl: boolean;
  options?: string | null;
}

export async function discoverDatabases(cfg: DiscoverDatabasesConfig): Promise<string[]> {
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
