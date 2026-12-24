import { Pool, types, type PoolClient } from "pg";
import type { ConnectionConfig, DBEngine, AbortOptions } from "@/lib/types";
import { onConnectionChange, getConnection } from "@/lib/metadata/store";
import { logAcquire, logPoolError, type QueryLogContext } from "@/lib/logger";
import {
  POSTGRES_READ_STATEMENT_TIMEOUT,
  POSTGRES_WRITE_STATEMENT_TIMEOUT,
  POSTGRES_IDLE_IN_TRANSACTION_TIMEOUT,
  POSTGRES_CONNECT_TIMEOUT,
  DATABASE_ACQUIRE_TIMEOUT,
  POOL_EXTRA_CONNECTION_IDLE_TTL,
  POOL_MIN_SIZE,
  POOL_READ_MAX_SIZE,
  POOL_WRITE_MAX_SIZE,
} from "@/config";
import {
  roleCredentials,
  type Role,
  type DBClient,
  instrument,
  acquireWithTimeout,
  CLIENT_TIMEZONE,
  type TimezoneStamped,
  bindAbort,
} from "../pool/pools-helper";
import { PoolRegistry } from "../pool/registry";
import { cancelPostgresBackend } from "./cancel";
import { errorMessage, AbortError } from "@/lib/errors";
import { forMySQL, forPostgres } from "@/lib/federation/dsn";
import { NEVER_ABORTED } from "@/lib/promise";
import { disposable } from "@/lib/utils";

export type { DBClient } from "../pool/pools-helper";

types.setTypeParser(1114, (v) => v);
types.setTypeParser(1184, (v) => v);
types.setTypeParser(1082, (v) => v);

const pools = new PoolRegistry(createPostgresPool, {
  name: "postgres",
  key: (conn: ConnectionConfig, role: Role) => [conn.id, role],
});

interface PoolHandle {
  conn: ConnectionConfig;
  pool: Pool;
}

interface ConnectionTestResult {
  read: string | null;
  write: string | null;
}

interface ClientWithPid {
  processID?: number | null;
}

interface NameRow {
  name: string;
}

interface InFlightQuery {
  active: boolean;
}

function createPostgresPool(conn: ConnectionConfig, role: Role): Pool & AsyncDisposable {
  const { user, password } = roleCredentials(conn, role);
  const pool = new Pool({
    host: conn.host,
    port: conn.port,
    database: conn.database,
    user,
    password,
    ssl: conn.ssl ? { rejectUnauthorized: false } : undefined,
    max: role === "read" ? POOL_READ_MAX_SIZE : POOL_WRITE_MAX_SIZE,
    min: POOL_MIN_SIZE,
    idleTimeoutMillis: POOL_EXTRA_CONNECTION_IDLE_TTL,
    keepAlive: true,
    connectionTimeoutMillis: POSTGRES_CONNECT_TIMEOUT,
    options: `-c statement_timeout=${role === "read" ? POSTGRES_READ_STATEMENT_TIMEOUT : POSTGRES_WRITE_STATEMENT_TIMEOUT} -c idle_in_transaction_session_timeout=${POSTGRES_IDLE_IN_TRANSACTION_TIMEOUT}`,
  });
  pool.on("error", (err) => logPoolError({ connection: conn.name, engine: conn.engine, role }, err));
  return disposable(pool, () => pool.end());
}

export function getPool(conn: ConnectionConfig, role: Role): Pool {
  if (role === "write" && conn.readOnly) {
    throw new Error(`Connection "${conn.name}" is read-only`);
  }
  return pools.acquire(conn, role);
}

export function closePools(connectionId: string): void {
  for (const role of ["read", "write"] as const) {
    pools.delete([connectionId, role]);
  }
}

onConnectionChange(closePools);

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

function backendPid(client: PoolClient): number | null {
  return (client as unknown as ClientWithPid).processID ?? null;
}

export async function getPostgresClient(conn: ConnectionConfig, role: Role, timezone: string, opts: AbortOptions): Promise<DBClient> {
  const ctx: QueryLogContext = { connection: conn.name, engine: conn.engine, role };
  const pool = getPool(conn, role);
  const acquireStartedAt = performance.now();
  let client;
  try {
    client = await acquireWithTimeout(
      pool.connect(),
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
    await ensureSessionTimezone(client, timezone);
  } catch (e) {
    client.release(true);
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
    const processID = backendPid(client);
    if (processID == null) {
      dispose(() => client.release(true));
      return;
    }
    pendingCancel = cancelPostgresBackend(conn, role, processID).catch((e) => {
      logPoolError({ connection: conn.name, engine: conn.engine, role }, e);
      dispose(() => client.release(true));
    });
  };

  return instrument(
    {
      async query(sql, params, opts) {
        const current = { active: true };
        const detach = bindAbort(opts.signal, cancel);
        inFlight = current;
        try {
          const res = await client.query(sql, params);
          return {
            rows: res.rows,
            rowCount: res.rowCount ?? 0,
            fields: res.fields.map((f) => ({ name: f.name, dataTypeID: f.dataTypeID, tableID: f.tableID, columnID: f.columnID })),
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

export async function getPoolByName(connectionName: string, role: Role): Promise<PoolHandle> {
  const conn = await getConnection(connectionName);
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
    return forMySQL({ host: conn.host, port: conn.port, user, password: pass ?? "", database: conn.database });
  }
  return forPostgres({
    host: conn.host,
    port: conn.port,
    user,
    password: pass ?? "",
    database: conn.database,
    ssl: conn.ssl,
  });
}

interface ProbeConfig {
  engine: DBEngine;
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl: boolean;
  options: string | null | undefined;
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
        ...(cfg.database && { database: cfg.database }),
        user: cfg.user,
        password: cfg.password,
        ...(cfg.ssl && { ssl: { rejectUnauthorized: false } }),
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

export async function testConnection(conn: ConnectionConfig, signal?: AbortSignal): Promise<ConnectionTestResult> {
  if (signal?.aborted) throw signal.reason ?? new AbortError();
  if (conn.engine === "duckdb") {
    const { probeFileConnection } = await import("@/app/api/database/duckdb/pool");
    return { read: await probeFileConnection(conn, { signal: signal ?? NEVER_ABORTED }), write: null };
  }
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
  engine: DBEngine;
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
        ...(cfg.database && { database: cfg.database }),
        user: cfg.user,
        password: cfg.password || "",
        ...(cfg.ssl && { ssl: { rejectUnauthorized: false } }),
        connectTimeout: 7_000,
      });
      const [rows] = await conn.query(
        "SELECT schema_name AS name FROM information_schema.schemata WHERE schema_name NOT IN ('information_schema', 'mysql', 'performance_schema', 'sys') ORDER BY 1",
      );
      return (rows as NameRow[]).map((r) => r.name);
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
      const res = await pool.query("SELECT datname AS name FROM pg_database WHERE datallowconn = true AND NOT datistemplate ORDER BY 1");
      return res.rows.map((r: any) => String(r.name));
    } catch {
      return [];
    } finally {
      await pool.end().catch(() => {});
    }
  }

  return [];
}
