// One mysql2 pool per (connection, role), mirroring lib/db/pools.ts for
// Postgres. Read pools are what introspection and (later) list/read use; write
// pools exist for CRUD. Dates come back as strings so the machine timezone
// never shifts a value, matching the Postgres pool's type parsers.
import { createPool, type Pool, type PoolConnection } from "mysql2/promise";
import type { ConnectionConfig } from "@/lib/types";
import { logAcquire, logPoolError, type QueryLogContext } from "@/lib/logger";
import {
  DB_ACQUIRE_TIMEOUT_MS,
  MYSQL_READ_MAX_EXECUTION_TIME_MS,
  MYSQL_WRITE_LOCK_WAIT_TIMEOUT_S,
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
import { cancelMysqlQuery } from "./cancel";
import { toUtcOffset } from "@/lib/timezone";

// Postgres enforces a statement_timeout at the connection level (see
// POSTGRES_READ_STATEMENT_TIMEOUT_MS in lib/config/database.ts) so a
// slow/unindexed query gets killed by the server itself — the query stops
// consuming CPU/locks/memory there, not just abandoned client-side — instead
// of hanging the pool (and eventually the target database) for however long
// a full scan takes. MySQL has no equivalent startup parameter, so it's set
// per connection here. MAX_EXECUTION_TIME only bounds read-only SELECTs,
// which is exactly what the read pool runs (listRows/listGroupedRows/
// export/introspection); the write pool's risk is lock contention rather
// than a runaway scan, so it gets a lock-wait cap instead.

// Idle pools are closed and forgotten rather than kept for the life of the
// process — see PoolRegistry and POOL_IDLE_TTL_MS.
const pools = new PoolRegistry<Pool>({
  idleMs: POOL_IDLE_TTL_MS,
  dispose: (pool) => void pool.end().catch(() => {}),
});

// A connection can be edited (host/port/database/credentials) without its id
// changing — the pool cached under this id:role would otherwise keep serving
// the pre-edit config forever. Called from the connections API on
// update/delete (see app/api/settings/connections/[id]/route.ts) so the next lookup
// recreates the pool from the current config.
export function closePools(connectionId: string): void {
  for (const role of ["read", "write"] as const) {
    const key = poolKey(connectionId, role);
    // delete() closes the pool via the registry's dispose.
    pools.delete(key);
  }
}

export function getMysqlPool(conn: ConnectionConfig, role: Role): Pool {
  if (role === "write" && conn.readOnly) {
    throw new Error(`Connection "${conn.name}" is read-only`);
  }
  const key = poolKey(conn.id, role);
  let pool = pools.get(key);
  if (!pool) {
    const { user, password } = roleCredentials(conn, role);
    pool = createPool({
      host: conn.host,
      port: conn.port,
      database: conn.database,
      user,
      password,
      ssl: conn.ssl ? { rejectUnauthorized: false } : undefined,
      connectionLimit: 5,
      connectTimeout: 8_000,
      // TCP keepalive so a connection dropped by a firewall/LB/NAT idle
      // timeout gets noticed at the socket level instead of sitting in the
      // pool looking healthy until something tries to use it and hangs
      // forever with no error on either side.
      enableKeepAlive: true,
      keepAliveInitialDelay: 10_000,
      // Bounded so a caller waiting on a connection fails with a clear
      // "pool exhausted" error instead of queuing indefinitely (the mysql2
      // default is 0 = unlimited) behind a connection that will never free up.
      queueLimit: 20,
      dateStrings: true,
      // Keep numeric/bigint values readable and lossless as strings where they
      // would overflow a JS number; the grid renders them as text anyway.
      supportBigNumbers: true,
      bigNumberStrings: true,
    });
    const ctx = { connection: conn.name, engine: conn.engine, role };
    // Fires once per physical connection, after the handshake completes (see
    // BasePool.getConnection in mysql2) — same timing as the Postgres pool's
    // `on("connect", ...)` this mirrors, so the session variable is set
    // before the connection is ever handed back to a caller.
    pool.on("connection", (connection) => {
      // mysql2's promise Pool only re-emits acquire/connection/enqueue/release
      // from the core pool — never "error" — so a pool-level listener is a
      // no-op. Each physical connection is its own EventEmitter and does emit
      // "error" for socket/protocol failures (PROTOCOL_CONNECTION_LOST,
      // ECONNRESET); with no listener here that error had nowhere to go and
      // no log line was ever produced for it.
      connection.on("error", (err) => logPoolError(ctx, err));
      if (role === "read") {
        connection.query(`SET SESSION MAX_EXECUTION_TIME=${MYSQL_READ_MAX_EXECUTION_TIME_MS}`);
      } else {
        connection.query(`SET SESSION innodb_lock_wait_timeout=${MYSQL_WRITE_LOCK_WAIT_TIMEOUT_S}`);
      }
    });
    pools.set(key, pool);
  }
  return pool;
}

// The mysql2 twin of the Postgres client's ensureSessionTimezone. MySQL applies
// the session zone to TIMESTAMP only; DATETIME is a wall clock and stays put,
// which is exactly the split we want and get for free.
async function ensureSessionTimezone(connection: PoolConnection, timezone: string): Promise<void> {
  const stamped = connection as unknown as TimezoneStamped;
  if (stamped[CLIENT_TIMEZONE] === timezone) return;
  // A named zone ("Asia/Kolkata") only works if the server's mysql.time_zone
  // tables were loaded via mysql_tzinfo_to_sql, which most installs (including
  // MySQL's own Docker image) never do — it fails with "Unknown or incorrect
  // time zone" otherwise. A numeric offset always works, so that's what MySQL
  // gets.
  await connection.query("SET time_zone = ?", [toUtcOffset(timezone)]);
  stamped[CLIENT_TIMEZONE] = timezone;
}

export async function getMysqlClient(
  conn: ConnectionConfig,
  role: Role,
  timezone: string,
  opts?: AbortOptions,
): Promise<DbClient> {
  const ctx: QueryLogContext = { connection: conn.name, engine: conn.engine, role };
  const pool = getMysqlPool(conn, role);
  const acquireStartedAt = performance.now();
  let connection;
  try {
    connection = await acquireWithTimeout(
      pool.getConnection(),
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
    await ensureSessionTimezone(connection, timezone);
  } catch (e) {
    // See getPostgresClient: nobody else can release this yet, and the usual
    // cause is a dead pooled connection, so it would drain the pool one
    // acquire at a time.
    connection.destroy();
    throw e;
  }

  const dispose = once();
  // See the Postgres client for both of these: release() waits on an in-flight
  // cancel so a late KILL can't hit another request's query on this thread, and
  // cancel is scoped to the statement that was actually running.
  let pendingCancel: Promise<void> | null = null;
  let inFlight: { active: boolean } | null = null;

  const cancel = () => {
    const current = inFlight;
    if (!current?.active) return;
    const { threadId } = connection;
    if (threadId == null) {
      dispose(() => connection.destroy());
      return;
    }
    pendingCancel = cancelMysqlQuery(conn, role, threadId).catch((e) => {
      logPoolError({ connection: conn.name, engine: conn.engine, role }, e);
      dispose(() => connection.destroy());
    });
  };

  return instrument(
    {
      async query(sql, params, opts) {
        const current = { active: true };
        const detach = bindAbort(opts?.signal, cancel);
        inFlight = current;
        try {
          const [results, fields] = await connection.query(sql, params);
          const isHeader = results && !Array.isArray(results);
          return {
            rows: isHeader ? [] : (results as any[]),
            rowCount: isHeader ? (results as any).affectedRows : (results as any[]).length,
            fields: (fields || []).map((f) => ({ name: f.name, columnType: f.columnType })),
            insertId: isHeader ? (results as any).insertId : undefined,
          };
        } finally {
          current.active = false;
          detach();
        }
      },
      release() {
        dispose(() => {
          if (pendingCancel) void pendingCancel.finally(() => connection.release());
          else connection.release();
        });
      },
      cancel,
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
}
