import type { DuckDBConnection } from "@duckdb/node-api";
import {
  DUCKDB_TARGET,
  assertAllowedOnServer,
  ensureAttachedOnServer,
  openLocalSession,
  openServerSession,
  readAll,
} from "./duckdb-runtime";
import type { AbortOptions, ConnectionConfig, DbEngine, QueryResult } from "@/lib/types";
import { connectionUri } from "@/app/api/database/postgres/pool";
import { mongoConnectionUri } from "@/app/api/database/mongo/client";
import { attachFileCache, ensureFileCache } from "@/app/api/database/duckdb/file/cache";
import {
  attachStorageTables,
  isStorageConnection,
  lockdownSql,
  usesFileCache,
  type StorageAccess,
} from "@/app/api/database/duckdb/storage/tables";
import { getDriver } from "@/app/api/database/registry";
import { MAX_ROWS } from "@/lib/guard/guard";
import { FEDERATED_QUERY_TIMEOUT_MS, FEDERATED_QUERY_CONCURRENCY, STORAGE_TIMEOUT_MS } from "@/config";
import { Semaphore } from "@/lib/federation/semaphore";
import { logger } from "@/lib/logger";
import { quoteIdentifier, quoteLiteral } from "@/lib/utils";

const federationLimiter = new Semaphore(FEDERATED_QUERY_CONCURRENCY);

const federationLog = logger.child({ component: "federation" });

const EXTENSIONS: Partial<Record<DbEngine, string>> = {
  postgres: "INSTALL postgres; LOAD postgres;",
  mysql: "INSTALL mysql; LOAD mysql;",
  mongo: "INSTALL mongo FROM community; LOAD mongo;",
};

function disposable(dispose: () => void): Disposable {
  return { [Symbol.dispose]: dispose };
}

function sanitizeAttachError(conn: ConnectionConfig, err: unknown): never {
  federationLog.error(
    { connection: conn.name, engine: conn.engine, err: err instanceof Error ? err.message : String(err) },
    "attach failed",
  );
  throw new Error(`Failed to attach connection "${conn.name}" for federation`);
}

function attachSql(conn: ConnectionConfig): string {
  const alias = quoteIdentifier(conn.name);
  if (conn.engine === "mongo") return `ATTACH ${quoteLiteral(mongoConnectionUri(conn, "read"))} AS ${alias} (TYPE MONGO)`;
  const type = conn.engine === "mysql" ? "mysql" : "postgres";
  return `ATTACH ${quoteLiteral(connectionUri(conn, "read"))} AS ${alias} (TYPE ${type}, READ_ONLY)`;
}

async function attachOnServer(db: DuckDBConnection, conn: ConnectionConfig): Promise<void> {
  await ensureAttachedOnServer(db, conn, async () => {
    const extension = EXTENSIONS[conn.engine];
    if (extension) await db.run(extension);
    await db.run(attachSql(conn));
  });
}

export async function attachConnections(
  db: DuckDBConnection,
  connections: ConnectionConfig[],
  remote: boolean,
  opts: AbortOptions,
): Promise<StorageAccess> {
  if (!remote) {
    for (const engine of new Set(connections.map((c) => c.engine))) {
      const extension = EXTENSIONS[engine];
      if (extension) await db.run(extension);
    }
  }
  const access: StorageAccess = { directories: [], paths: [], signature: "" };
  for (const conn of connections) {
    try {
      if (remote) await attachOnServer(db, conn);
      else if (isStorageConnection(conn)) {
        const attached = await attachStorageTables(db, conn, opts);
        access.directories.push(...attached.directories);
        access.paths.push(...attached.paths);
      } else if (conn.engine === "duckdb") await attachFileCache(db, conn, opts);
      else await db.run(attachSql(conn));
    } catch (e) {
      sanitizeAttachError(conn, e);
    }
  }
  return access;
}

export interface FederatedRunOptions extends AbortOptions {
  timezone?: string | undefined;
  params?: unknown[] | undefined;
}

export async function runFederated(
  connections: ConnectionConfig[],
  wrappedSql: string,
  originalSql: string,
  { signal, timezone, params }: FederatedRunOptions,
): Promise<QueryResult> {
  if (signal.aborted) throw new Error("Query cancelled");
  const started = Date.now();

  await Promise.all(
    connections.filter(usesFileCache).map((conn) =>
      ensureFileCache(conn, { signal }).catch((e: unknown) => {
        if (signal.aborted) throw new Error("Query cancelled");
        sanitizeAttachError(conn, e);
      }),
    ),
  );
  using _permit = disposable(await federationLimiter.acquire(signal));
  if (signal.aborted) throw new Error("Query cancelled");

  const serverTarget = DUCKDB_TARGET.kind === "server" && connections.every((c) => c.engine !== "duckdb") ? DUCKDB_TARGET : null;
  const remote = serverTarget !== null;
  using session = serverTarget ? await openServerSession(serverTarget, signal) : await openLocalSession();
  const db = session.conn;

  const interrupt = () => session.interrupt();
  const attachMs = connections.some((c) => c.engine === "duckdb")
    ? Math.max(FEDERATED_QUERY_TIMEOUT_MS, STORAGE_TIMEOUT_MS)
    : FEDERATED_QUERY_TIMEOUT_MS;
  let timer = setTimeout(interrupt, attachMs);
  signal.addEventListener("abort", interrupt);

  try {
    if (signal.aborted) throw new Error("Query cancelled");
    const access = await session.bounded(
      attachConnections(db, connections, remote, { signal }),
      signal,
      "Timed out attaching connections",
      attachMs,
    );
    clearTimeout(timer);
    timer = setTimeout(interrupt, FEDERATED_QUERY_TIMEOUT_MS);
    if (remote) {
      const names = connections.map((c) => c.name);
      await session.bounded(assertAllowedOnServer(db, wrappedSql, names), signal, "Timed out checking the query");
    }

    const only = connections.length === 1 ? connections[0] : undefined;
    if (only) {
      const conn = only;
      const schema = getDriver(conn.engine).defaultSchema(conn);
      await db.run(`USE ${quoteIdentifier(conn.name)}.${quoteIdentifier(schema)}`);
    }

    const zone = timezone ?? (remote ? "UTC" : undefined);
    if (zone) await db.run(`SET SESSION TimeZone = ${quoteLiteral(zone)}`);

    if (!remote) {
      const lockdown = lockdownSql(access);
      if (lockdown.length > 0) {
        for (const statement of lockdown) await db.run(statement);
        await db.run("SET enable_external_access=false");
      } else {
        await db.run("SET disabled_filesystems='LocalFileSystem'");
      }
      await db.run("SET lock_configuration=true");
    }

    if (signal.aborted) throw new Error("Query cancelled");
    const reader = await session.bounded(readAll(db, wrappedSql, params, remote), signal, "Federated query timed out");
    const columnNames = reader.columnNames();
    const columnTypes = reader.columnTypes().map((t) => String(t));
    const rawRows = reader.getRowObjectsJson() as Record<string, unknown>[];
    const truncated = rawRows.length > MAX_ROWS;
    const rows = truncated ? rawRows.slice(0, MAX_ROWS) : rawRows;
    return {
      columns: columnNames.map((name, i) => ({ name, type: columnTypes[i]?.toLowerCase() ?? "unknown" })),
      rows,
      rowCount: rows.length,
      truncated,
      durationMs: Date.now() - started,
      connections: connections.map((c) => c.name),
      sql: originalSql,
    };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", interrupt);
  }
}
