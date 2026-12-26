import { createPool, type Pool, type PoolConnection } from "mysql2/promise";
import type { ConnectionConfig, AbortOptions } from "@/lib/types";
import { logAcquire, logPoolError, type QueryLogContext } from "@/lib/logger";
import {
  DATABASE_ACQUIRE_TIMEOUT,
  MYSQL_READ_MAX_EXECUTION_TIME,
  MYSQL_WRITE_LOCK_WAIT_TIMEOUT_SECONDS,
  POOL_IDLE_TTL,
  POOL_MIN_SIZE,
  POOL_READ_MAX_SIZE,
  POOL_WRITE_MAX_SIZE,
} from "@/config";
import {
  roleCredentials,
  type Role,
  type DBClient,
  type QueryResultField,
  instrument,
  acquireWithTimeout,
  CLIENT_TIMEZONE,
  type TimezoneStamped,
  bindAbort,
} from "../pool/pools-helper";
import { PoolRegistry } from "../pool/registry";
import { cancelMysqlQuery } from "./cancel";
import { toUtcOffset } from "@/lib/timezone";
import { onConnectionChange } from "@/lib/metadata/store";
import { disposable } from "@/lib/utils";

function createMysqlPool(conn: ConnectionConfig, role: Role): Pool & AsyncDisposable {
  const { user, password } = roleCredentials(conn, role);
  const pool = createPool({
    host: conn.host,
    port: conn.port,
    database: conn.database,
    user,
    password,
    ...(conn.ssl && { ssl: { rejectUnauthorized: false } }),
    connectionLimit: role === "read" ? POOL_READ_MAX_SIZE : POOL_WRITE_MAX_SIZE,
    maxIdle: POOL_MIN_SIZE,
    idleTimeout: POOL_IDLE_TTL,
    connectTimeout: 8_000,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10_000,
    queueLimit: 20,
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
  });
  const ctx = { connection: conn.name, engine: conn.engine, role };
  pool.on("connection", (connection) => {
    connection.on("error", (err) => logPoolError(ctx, err));
    if (role === "read") {
      connection.query(`SET SESSION MAX_EXECUTION_TIME=${MYSQL_READ_MAX_EXECUTION_TIME}`);
    } else {
      connection.query(`SET SESSION innodb_lock_wait_timeout=${MYSQL_WRITE_LOCK_WAIT_TIMEOUT_SECONDS}`);
    }
  });
  return disposable(pool, () => pool.end());
}

const pools = new PoolRegistry(createMysqlPool, {
  name: "mysql",
  key: (conn: ConnectionConfig, role: Role) => [conn.id, role],
});

interface InFlightQuery {
  active: boolean;
}

export function closePools(connectionId: string): void {
  for (const role of ["read", "write"] as const) pools.delete([connectionId, role]);
}

onConnectionChange(closePools);

export function getMysqlPool(conn: ConnectionConfig, role: Role): Pool {
  if (role === "write" && conn.readOnly) {
    throw new Error(`Connection "${conn.name}" is read-only`);
  }
  return pools.acquire(conn, role);
}

async function ensureSessionTimezone(connection: PoolConnection, timezone: string): Promise<void> {
  const stamped = connection as unknown as TimezoneStamped;
  if (stamped[CLIENT_TIMEZONE] === timezone) return;
  await connection.query("SET time_zone = ?", [toUtcOffset(timezone)]);
  stamped[CLIENT_TIMEZONE] = timezone;
}

export async function getMysqlClient(conn: ConnectionConfig, role: Role, timezone: string, opts: AbortOptions): Promise<DBClient> {
  const ctx: QueryLogContext = { connection: conn.name, engine: conn.engine, role };
  const pool = getMysqlPool(conn, role);
  const acquireStartedAt = performance.now();
  let connection;
  try {
    connection = await acquireWithTimeout(
      pool.getConnection(),
      DATABASE_ACQUIRE_TIMEOUT,
      `Timed out acquiring a connection from "${conn.name}" (${role}) after ${DATABASE_ACQUIRE_TIMEOUT}ms`,
      opts,
    );
  } catch (e) {
    logAcquire(ctx, performance.now() - acquireStartedAt, e);
    throw e;
  }
  logAcquire(ctx, performance.now() - acquireStartedAt);
  try {
    await ensureSessionTimezone(connection, timezone);
  } catch (e) {
    connection.destroy();
    throw e;
  }

  let disposed = false;
  function dispose(release: () => void): void {
    if (disposed) return;
    disposed = true;
    release();
  }
  let pendingCancel: Promise<void> | null = null;
  let inFlight: InFlightQuery | null = null;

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
        const detach = bindAbort(opts.signal, cancel);
        inFlight = current;
        try {
          const [results, fields] = await connection.query(sql, params);
          const isHeader = results && !Array.isArray(results);
          return {
            rows: isHeader ? [] : (results as any[]),
            rowCount: isHeader ? (results as any).affectedRows : (results as any[]).length,
            fields: (fields || []).map((f) => {
              const fieldOpts: Pick<QueryResultField, "columnType" | "sourceTable" | "sourceColumn"> = {};
              if (f.columnType !== undefined) fieldOpts.columnType = f.columnType;
              if (f.orgTable) fieldOpts.sourceTable = f.orgTable;
              if (f.orgName) fieldOpts.sourceColumn = f.orgName;
              return { name: f.name, ...fieldOpts };
            }),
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
