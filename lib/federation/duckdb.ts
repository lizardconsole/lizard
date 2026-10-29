import type { DuckDBConnection } from "@duckdb/node-api";
import {
  DUCKDB_TARGET,
  assertAllowedOnServer,
  ensureAttachedOnServer,
  openLocalSession,
  openServerSession,
  readAll,
} from "./duckdb-runtime";
import type { ConnectionConfig, DbEngine, QueryResult } from "@/lib/types";
import { connectionUri } from "@/app/api/database/postgres/pool";
import { mongoConnectionUri } from "@/app/api/database/mongo/client";
import { attachFileCache } from "@/app/api/database/duckdb/file-cache";
import { getDriver } from "@/app/api/database/registry";
import { MAX_ROWS } from "@/lib/guard/guard";
import { FEDERATED_QUERY_TIMEOUT_MS, FEDERATED_QUERY_CONCURRENCY } from "@/config";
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

export async function attachConnections(db: DuckDBConnection, connections: ConnectionConfig[], remote: boolean): Promise<void> {
  if (!remote) {
    for (const engine of new Set(connections.map((c) => c.engine))) {
      const extension = EXTENSIONS[engine];
      if (extension) await db.run(extension);
    }
  }
  for (const conn of connections) {
    try {
      if (remote) await attachOnServer(db, conn);
      else if (conn.engine === "duckdb") await attachFileCache(db, conn);
      else await db.run(attachSql(conn));
    } catch (e) {
      sanitizeAttachError(conn, e);
    }
  }
}

export async function runFederated(
  connections: ConnectionConfig[],
  wrappedSql: string,
  originalSql: string,
  signal: AbortSignal,
  timezone?: string,

  params?: unknown[],
): Promise<QueryResult> {
  if (signal.aborted) throw new Error("Query cancelled");
  const started = Date.now();

  using _permit = disposable(await federationLimiter.acquire(signal));
  if (signal.aborted) throw new Error("Query cancelled");

  const serverTarget = DUCKDB_TARGET.kind === "server" && connections.every((c) => c.engine !== "duckdb") ? DUCKDB_TARGET : null;
  const remote = serverTarget !== null;
  using session = serverTarget ? await openServerSession(serverTarget, signal) : await openLocalSession();
  const db = session.conn;

  const interrupt = () => {
    try {
      db.interrupt();
    } catch {}
  };
  const timer = setTimeout(interrupt, FEDERATED_QUERY_TIMEOUT_MS);
  signal.addEventListener("abort", interrupt);

  try {
    if (signal.aborted) throw new Error("Query cancelled");
    await session.bounded(attachConnections(db, connections, remote), signal, "Timed out attaching connections");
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
      await db.run("SET disabled_filesystems='LocalFileSystem'");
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
