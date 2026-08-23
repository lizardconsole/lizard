// Federation engine: an embedded DuckDB that ATTACHes multiple Postgres/MySQL
// databases READ_ONLY (with each connection's *read* credentials), plus any
// MongoDB connections via the community `mongo` extension (inherently
// read-only — it has no write path to guard, unlike the SQL engines which
// need the explicit READ_ONLY attach flag), and runs one cross-database
// SELECT. No DDL ever touches the user's databases. Lizard issues the
// attachments itself — model SQL that tries to ATTACH/INSTALL/etc. is
// rejected by the guard before it gets here.
import { DuckDBInstance, type DuckDBValue } from "@duckdb/node-api";
import type { ConnectionConfig, QueryResult } from "@/lib/types";
import { connectionUri } from "@/app/api/database/postgres/pool";
import { mongoConnectionUri } from "@/app/api/database/mongo/client";
import { getDriver } from "@/app/api/database/registry";
import { MAX_ROWS } from "@/lib/guard/guard";
import { FEDERATED_QUERY_TIMEOUT_MS, FEDERATED_QUERY_CONCURRENCY } from "@/config";
import { Semaphore } from "@/lib/federation/semaphore";
import { logger } from "@/lib/logger";

import { quoteIdentifier, quoteLiteral } from "@/lib/utils";

// Caps how many federated queries may be attaching/running at once,
// fleet-wide — see FEDERATED_QUERY_CONCURRENCY's own comment for why this
// exists (federated ATTACHes bypass every per-connection pool cap).
const federationLimiter = new Semaphore(FEDERATED_QUERY_CONCURRENCY);

const federationLog = logger.child({ component: "federation" });

// ATTACH errors from the postgres/mysql/mongo DuckDB extensions commonly
// echo the connection string verbatim (bad host, auth failure, unreachable
// port) — which for us means a `postgresql://user:password@host/db` or mongo
// URI literal leaking straight into a client-facing error message (the AI
// routes stream caught errors' `.message` back over SSE). Log the real error
// server-side first (auth/DNS/TLS detail an operator actually needs), then
// map it to a message naming only the connection, never the driver's raw
// text, before it's allowed to propagate to the client.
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
  // Typed unknown[] at every call-site boundary above this (QueryRequest,
  // DbClient.query) to stay driver-agnostic; narrowed to duckdb's own value
  // type only here, right before handing it to runAndReadAll.
  params?: unknown[],
): Promise<QueryResult> {
  if (signal.aborted) throw new Error("Query cancelled");
  const started = Date.now();

  const release = await federationLimiter.acquire(signal);
  if (signal.aborted) {
    release();
    throw new Error("Query cancelled");
  }
  try {
    const instance = await DuckDBInstance.create(":memory:");
    try {
      const db = await instance.connect();
      try {
        // Bound and interrupt the ATTACH/setup phase too, not just the final
        // query: each ATTACH is a real network round-trip to a source
        // database, and an unreachable/slow host would otherwise hang here
        // indefinitely — uninterruptible by either the caller's own signal or
        // FEDERATED_QUERY_TIMEOUT_MS, which previously only wrapped the query
        // that runs *after* every connection was already attached.
        const interrupt = () => {
          try {
            db.interrupt();
          } catch {
            /* already finished */
          }
        };
        const timer = setTimeout(interrupt, FEDERATED_QUERY_TIMEOUT_MS);
        signal.addEventListener("abort", interrupt);

        try {
          if (connections.some((c) => c.engine === "postgres")) {
            await db.run("INSTALL postgres; LOAD postgres;");
          }
          if (connections.some((c) => c.engine === "mysql")) {
            await db.run("INSTALL mysql; LOAD mysql;");
          }
          if (connections.some((c) => c.engine === "mongo")) {
            await db.run("INSTALL mongo FROM community; LOAD mongo;");
          }
          for (const conn of connections) {
            try {
              if (conn.engine === "mongo") {
                await db.run(
                  `ATTACH ${quoteLiteral(mongoConnectionUri(conn, "read"))} AS ${quoteIdentifier(conn.name)} (TYPE MONGO)`,
                );
                continue;
              }
              const type = conn.engine === "mysql" ? "mysql" : "postgres";
              await db.run(
                `ATTACH ${quoteLiteral(connectionUri(conn, "read"))} AS ${quoteIdentifier(conn.name)} (TYPE ${type}, READ_ONLY)`,
              );
            } catch (e) {
              sanitizeAttachError(conn, e);
            }
          }
          // With only one connection attached, default to it — and to its own
          // default schema — so unqualified/`"schema"."table"` refs work the same
          // way they would through that connection's native client (e.g. `select *
          // from users` or `"public"."users"`, not `conn1.public.users`) —
          // qualification is only actually needed once there's more than one
          // connection. Pinning the schema too, not just the catalog, matters: a
          // bare `USE <connection>` alone leaves DuckDB's default schema at
          // whatever it falls back to internally, which doesn't exist in the
          // attached database — and a caller-written "schema"."table" becomes
          // ambiguous the moment that schema name coincides with the connection
          // name, which happens routinely for Mongo/MySQL (their synthetic schema
          // defaults to the connection's own database name).
          if (connections.length === 1) {
            const conn = connections[0];
            const schema = getDriver(conn.engine).defaultSchema(conn);
            await db.run(`USE ${quoteIdentifier(conn.name)}.${quoteIdentifier(schema)}`);
          }

          // Match the session zone the single-connection path uses, so a federated
          // query renders TIMESTAMPTZ the same way the same data would render when
          // read directly. Must precede the lock below, which freezes configuration.
          // Bound as a parameter — the value originates in a client cookie.
          if (timezone) await db.run("SET TimeZone=?", [timezone]);

          // lock the sandbox: no filesystem, no further configuration changes
          await db.run("SET disabled_filesystems='LocalFileSystem'");
          await db.run("SET lock_configuration=true");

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
      } finally {
        try {
          db.closeSync();
        } catch {
          /* noop */
        }
      }
    } finally {
      // DuckDBConnection.closeSync() (above) only disconnects the session; it
      // never touches the owning DuckDBInstance's native handle. Without this
      // every federated query leaked a native DuckDB instance (in-memory
      // catalog, buffer pool, threads) for the life of the process — see
      // mongo/duckdb-pool.ts, which already closes its own pooled instances
      // this way.
      try {
        instance.closeSync();
      } catch {
        /* noop */
      }
    }
  } finally {
    release();
  }
}

