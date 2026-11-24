import { createPool, type Pool, type PoolConnection } from "mysql2/promise";
import type { ConnectionConfig, AbortOptions } from "@/lib/types";
import { logAcquire, logPoolError, type QueryLogContext } from "@/lib/logger";
import { DB_ACQUIRE_TIMEOUT_MS, MYSQL_READ_MAX_EXECUTION_TIME_MS, MYSQL_WRITE_LOCK_WAIT_TIMEOUT_S, POOL_IDLE_TTL_MS } from "@/config";
import {
  poolKey,
  roleCredentials,
  type Role,
  type DBClient,
  type QueryResultField,
  instrument,
  acquireWithTimeout,
  CLIENT_TIMEZONE,
  type TimezoneStamped,
  bindAbort,
  once,
} from "../pool/pools-helper";
import { PoolRegistry } from "../pool/registry";
import { cancelMysqlQuery } from "./cancel";
import { toUtcOffset } from "@/lib/timezone";
import { onConnectionChange } from "@/lib/metadata/store";

const pools = new PoolRegistry<Pool>({
  idleMs: POOL_IDLE_TTL_MS,
  dispose: (pool) => void pool.end().catch(() => {}),
});

interface InFlightQuery {
  active: boolean;
}

export function closePools(connectionId: string): void {
  for (const role of ["read", "write"] as const) {
    const key = poolKey(connectionId, role);
    pools.delete(key);
  }
}

onConnectionChange(closePools);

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
      ...(conn.ssl && { ssl: { rejectUnauthorized: false } }),
      connectionLimit: role === "read" ? 12 : 5,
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
        connection.query(`SET SESSION MAX_EXECUTION_TIME=${MYSQL_READ_MAX_EXECUTION_TIME_MS}`);
      } else {
        connection.query(`SET SESSION innodb_lock_wait_timeout=${MYSQL_WRITE_LOCK_WAIT_TIMEOUT_S}`);
      }
    });
    pools.set(key, pool);
  }
  return pool;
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
    await ensureSessionTimezone(connection, timezone);
  } catch (e) {
    connection.destroy();
    throw e;
  }

  const dispose = once();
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
