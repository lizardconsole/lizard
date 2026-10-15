import { DuckDBInstance, type DuckDBValue } from "@duckdb/node-api";
import type { ConnectionConfig, QueryResult } from "@/lib/types";
import { connectionUri } from "@/app/api/database/postgres/pool";
import { mongoConnectionUri } from "@/app/api/database/mongo/client";
import { attachFileConnection, fileColumnWidgets, loadFileExtensions } from "@/app/api/database/duckdb/file-tables";
import { getDriver } from "@/app/api/database/registry";
import { MAX_ROWS } from "@/lib/guard/guard";
import { FEDERATED_QUERY_TIMEOUT_MS, FEDERATED_QUERY_CONCURRENCY } from "@/config";
import { Semaphore } from "@/lib/federation/semaphore";
import { logger } from "@/lib/logger";

import { quoteIdentifier, quoteLiteral } from "@/lib/utils";

const federationLimiter = new Semaphore(FEDERATED_QUERY_CONCURRENCY);

const federationLog = logger.child({ component: "federation" });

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

  const dbInstance = await DuckDBInstance.create(":memory:");
  using instance = Object.assign(dbInstance, {
    [Symbol.dispose]: () => {
      try {
        dbInstance.closeSync();
      } catch {}
    },
  });
  const dbConn = await instance.connect();
  using db = Object.assign(dbConn, {
    [Symbol.dispose]: () => {
      try {
        dbConn.closeSync();
      } catch {}
    },
  });

  const interrupt = () => {
    try {
      db.interrupt();
    } catch {}
  };
  const timer = setTimeout(interrupt, FEDERATED_QUERY_TIMEOUT_MS);
  signal.addEventListener("abort", interrupt);

  try {
    if (signal.aborted) throw new Error("Query cancelled");
    if (connections.some((c) => c.engine === "postgres")) {
      await db.run("INSTALL postgres; LOAD postgres;");
    }
    if (connections.some((c) => c.engine === "mysql")) {
      await db.run("INSTALL mysql; LOAD mysql;");
    }
    if (connections.some((c) => c.engine === "mongo")) {
      await db.run("INSTALL mongo FROM community; LOAD mongo;");
    }
    await loadFileExtensions(
      db,
      connections.filter((c) => c.engine === "duckdb"),
    );
    for (const conn of connections) {
      try {
        if (conn.engine === "duckdb") {
          await attachFileConnection(db, conn, await fileColumnWidgets(conn));
          continue;
        }
        if (conn.engine === "mongo") {
          await db.run(`ATTACH ${quoteLiteral(mongoConnectionUri(conn, "read"))} AS ${quoteIdentifier(conn.name)} (TYPE MONGO)`);
          continue;
        }
        const type = conn.engine === "mysql" ? "mysql" : "postgres";
        await db.run(`ATTACH ${quoteLiteral(connectionUri(conn, "read"))} AS ${quoteIdentifier(conn.name)} (TYPE ${type}, READ_ONLY)`);
      } catch (e) {
        sanitizeAttachError(conn, e);
      }
    }

    const only = connections.length === 1 ? connections[0] : undefined;
    if (only) {
      const conn = only;
      const schema = getDriver(conn.engine).defaultSchema(conn);
      await db.run(`USE ${quoteIdentifier(conn.name)}.${quoteIdentifier(schema)}`);
    }

    if (timezone) await db.run("SET TimeZone=?", [timezone]);

    await db.run("SET disabled_filesystems='LocalFileSystem'");
    await db.run("SET lock_configuration=true");

    if (signal.aborted) throw new Error("Query cancelled");
    const reader = await db.runAndReadAll(wrappedSql, params as DuckDBValue[] | undefined);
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
