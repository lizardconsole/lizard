// One pg Pool per (connection, role). Read pools carry statement timeouts and
// are the only pools AI/chart/list queries ever touch. Write pools exist only
// for the CRUD service.
import { Pool, types } from "pg";
import type { ConnectionConfig, DbEngine } from "@/lib/types";
import { getConnection } from "@/lib/metadata/store";
import { logQuery, logAcquire, logPoolError, type QueryLogContext } from "@/lib/logger";
import {
  POSTGRES_READ_STATEMENT_TIMEOUT_MS,
  POSTGRES_WRITE_STATEMENT_TIMEOUT_MS,
  POSTGRES_IDLE_IN_TRANSACTION_TIMEOUT_MS,
  POSTGRES_CONNECT_TIMEOUT_MS,
  DB_ACQUIRE_TIMEOUT_MS,
  POOL_IDLE_TTL_MS,
} from "@/config";
import { poolKey, type Role } from "../pools-helper";
import { PoolRegistry } from "../pool-registry";
import { toUtcOffset } from "@/lib/timezone";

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
    const user = role === "read" ? conn.readUser : conn.writeUser || conn.readUser;
    const password = role === "read" ? conn.readPassword : (conn.writePassword ?? conn.readPassword ?? "");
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

export interface DbClient {
  query(
    sql: string,
    params?: unknown[],
  ): Promise<{
    rows: Record<string, any>[];
    rowCount: number;
    fields: { name: string; dataTypeID?: number; columnType?: number }[];
    insertId?: number;
  }>;
  release(): void;
  // Abandons whatever query is currently in flight on this connection by
  // destroying the underlying socket rather than gracefully finishing it —
  // for a manual Stop button. The driver's pending query promise rejects as
  // a result; callers should expect that instead of a normal result/error.
  // Mutually exclusive with release(): whichever fires first wins, so a
  // caller can always call release() in a `finally` without double-releasing.
  cancel(): void;
  beginTransaction(): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
}

// Every statement this app runs against a target database goes through
// DbClient.query, so timing/tracing belongs here rather than at each call
// site. See lib/logger.ts for the env switches.
function instrument(client: DbClient, ctx: QueryLogContext): DbClient {
  return {
    ...client,
    async query(sql, params) {
      const startedAt = performance.now();
      try {
        const res = await client.query(sql, params);
        logQuery(ctx, sql, params, performance.now() - startedAt, { rowCount: res.rowCount });
        return res;
      } catch (e) {
        logQuery(ctx, sql, params, performance.now() - startedAt, { error: e });
        throw e;
      }
    },
  };
}

// pool.connect()/pool.getConnection() had no bound at all: a connection that
// looks idle to the pool but is actually dead on the wire (dropped by a
// firewall/LB, killed server-side) would hang here forever with nothing
// logged, since instrument() only starts timing once a connection is already
// in hand. If the acquire eventually does resolve after we've timed out,
// release it immediately instead of leaking it out of the pool's limited
// connection count.
function acquireWithTimeout<T extends { release: () => void }>(
  acquire: Promise<T>,
  ms: number,
  message: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      reject(new Error(message));
    }, ms);
    acquire.then(
      (conn) => {
        clearTimeout(timer);
        if (timedOut) {
          conn.release();
        } else {
          resolve(conn);
        }
      },
      (err) => {
        clearTimeout(timer);
        if (!timedOut) reject(err);
      },
    );
  });
}

// The zone a pooled backend is currently set to, stamped on the client object
// the pool hands back so it survives release/reuse. Pools stay keyed by
// connection+role: keying them by timezone as well would multiply an already
// unbounded registry by the number of zones in use, which at a database per
// microservice is thousands of extra pools for a setting that changes rarely.
const CLIENT_TIMEZONE = Symbol("lizard.timezone");

type TimezoneStamped = { [CLIENT_TIMEZONE]?: string };

export async function getClient(conn: ConnectionConfig, role: Role, timezone?: string): Promise<DbClient> {
  const ctx: QueryLogContext = { connection: conn.name, engine: conn.engine, role };

  if (conn.engine === "postgres") {
    const pool = getPool(conn, role);
    const acquireStartedAt = performance.now();
    let client;
    try {
      client = await acquireWithTimeout(
        pool.connect(),
        DB_ACQUIRE_TIMEOUT_MS,
        `Timed out acquiring a connection from "${conn.name}" (${role}) after ${DB_ACQUIRE_TIMEOUT_MS}ms`,
      );
    } catch (e) {
      logAcquire(ctx, performance.now() - acquireStartedAt, e);
      throw e;
    }
    logAcquire(ctx, performance.now() - acquireStartedAt);
    const stamped = client as unknown as TimezoneStamped;
    // Every connection gets UTC as its floor the first time we ever see it,
    // so it never inherits the database server's local zone. This used to run
    // from the pool's "connect" event instead — but pg-pool emits that and
    // hands the same client to the next caller in the same synchronous tick,
    // without awaiting the listener. Nothing stopped that caller's own
    // client.query() from firing while this one was still in flight: two
    // overlapping queries on one connection, which node-postgres now warns
    // about and will refuse outright in pg@9. Awaiting it here, before the
    // client is ever returned to a caller, makes the two calls sequential
    // instead of racing.
    if (stamped[CLIENT_TIMEZONE] === undefined) {
      await client.query("SET timezone = 'UTC'");
      stamped[CLIENT_TIMEZONE] = "UTC";
    }
    // Only when it actually differs. A pooled connection is almost always
    // handed back to a request in the same zone, so in practice this fires
    // once per backend and never again — the per-pool cost of keying pools by
    // zone, without the pool count.
    //
    // set_config() rather than `SET TIME ZONE`, because it takes the zone as a
    // bound parameter; SET's argument can't be parameterized, and this value
    // originates in a client cookie.
    if (timezone && stamped[CLIENT_TIMEZONE] !== timezone) {
      try {
        await client.query("SELECT set_config('TimeZone', $1, false)", [timezone]);
        stamped[CLIENT_TIMEZONE] = timezone;
      } catch {
        // A zone `Intl` accepts (see lib/timezone.ts's validation) can still
        // be one this server's own zoneinfo doesn't carry — legacy tzdata
        // aliases like "Asia/Calcutta" are a real example, still what some
        // OSes report, rejected by Postgres's official Docker image. Falling
        // back to the UTC floor already set above beats failing the query
        // outright over a display-only setting.
        stamped[CLIENT_TIMEZONE] = "UTC";
      }
    }
    let released = false;
    return instrument(
      {
        async query(sql, params) {
          const res = await client.query(sql, params);
          return {
            rows: res.rows,
            rowCount: res.rowCount ?? 0,
            fields: res.fields.map((f) => ({ name: f.name, dataTypeID: f.dataTypeID })),
          };
        },
        release() {
          if (released) return;
          released = true;
          client.release();
        },
        cancel() {
          if (released) return;
          released = true;
          // Destroy rather than gracefully release — the pool never sees a
          // reusable connection back, and the dropped socket is what gets
          // Postgres itself to notice and abort the in-flight query.
          client.release(true);
        },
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
  } else if (conn.engine === "mysql") {
    const { getMysqlPool } = await import("@/app/api/database/mysql/pool");
    const pool = getMysqlPool(conn, role);
    const acquireStartedAt = performance.now();
    let connection;
    try {
      connection = await acquireWithTimeout(
        pool.getConnection(),
        DB_ACQUIRE_TIMEOUT_MS,
        `Timed out acquiring a connection from "${conn.name}" (${role}) after ${DB_ACQUIRE_TIMEOUT_MS}ms`,
      );
    } catch (e) {
      logAcquire(ctx, performance.now() - acquireStartedAt, e);
      throw e;
    }
    logAcquire(ctx, performance.now() - acquireStartedAt);
    // Same lazy stamp as the Postgres branch above. MySQL applies the session
    // zone to TIMESTAMP only; DATETIME is a wall clock and stays put, which is
    // exactly the split we want and get for free.
    if (timezone) {
      const stamped = connection as unknown as TimezoneStamped;
      if (stamped[CLIENT_TIMEZONE] !== timezone) {
        // A named zone ("Asia/Kolkata") only works if the server's
        // mysql.time_zone tables were loaded via mysql_tzinfo_to_sql, which
        // most installs (including MySQL's own Docker image) never do — it
        // fails with "Unknown or incorrect time zone" otherwise. A numeric
        // offset always works, so that's what MySQL gets.
        await connection.query("SET time_zone = ?", [toUtcOffset(timezone)]);
        stamped[CLIENT_TIMEZONE] = timezone;
      }
    }
    let released = false;
    return instrument(
      {
        async query(sql, params) {
          const [results, fields] = await connection.query(sql, params);
          const isHeader = results && !Array.isArray(results);
          return {
            rows: isHeader ? [] : (results as any[]),
            rowCount: isHeader ? (results as any).affectedRows : (results as any[]).length,
            fields: (fields || []).map((f) => ({ name: f.name, columnType: f.columnType })),
            insertId: isHeader ? (results as any).insertId : undefined,
          };
        },
        release() {
          if (released) return;
          released = true;
          connection.release();
        },
        cancel() {
          if (released) return;
          released = true;
          // mysql2 has no query-cancel call — forcibly closing the socket is
          // what gets MySQL itself to notice and kill the in-flight query,
          // same idea as the Postgres branch's release(true).
          connection.destroy();
        },
        async beginTransaction() {
          await connection.beginTransaction();
        },
        async commit() {
          await connection.commit();
        },
        async rollback() {
          await connection.rollback();
        },
      },
      ctx,
    );
  } else {
    throw new Error(`Engine "${conn.engine}" is not supported yet`);
  }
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
