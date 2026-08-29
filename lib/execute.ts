import type { QueryRequest, QueryResult, SqlDialect } from "@/lib/types";
import { guardSql, GuardError, MAX_ROWS } from "@/lib/guard/guard";
import { dialectForEngines, DialectError } from "@/lib/query-target";
import { SingleFlight } from "@/lib/single-flight";
import { Semaphore } from "@/lib/federation/semaphore";
import { SINGLE_QUERY_CONCURRENCY_PER_CONNECTION } from "@/config";
import { getConnection, logAudit } from "@/lib/metadata/store";
import { getClient } from "@/app/api/database";
import { QueryCancelledError } from "@/app/api/database/pool/pools-helper";
import { runFederated } from "@/lib/federation/duckdb";
import { getDialect } from "@/app/api/database/registry";
import { cacheKeyFor, getCached, setCached } from "@/lib/query-cache";
import { requestTimezone } from "@/lib/timezone";

const OID_TYPES: Record<number, string> = {
  16: "boolean",
  20: "bigint",
  21: "smallint",
  23: "integer",
  25: "text",
  114: "json",
  700: "real",
  701: "double",
  1043: "varchar",
  1082: "date",
  1114: "timestamp",
  1184: "timestamptz",
  1700: "numeric",
  2950: "uuid",
  3802: "jsonb",
};

const MYSQL_TYPES: Record<number, string> = {
  1: "tinyint",
  2: "smallint",
  3: "integer",
  4: "float",
  5: "double",
  8: "bigint",
  9: "mediumint",
  10: "date",
  11: "time",
  12: "datetime",
  13: "year",
  245: "json",
  246: "decimal",
  253: "varchar",
  254: "char",
};

export { GuardError };

const inFlight = new SingleFlight<QueryResult>();

const connectionSemaphores = new Map<string, Semaphore>();

function withConnectionPermit<T>(
  conn: { id: string },
  signal: AbortSignal,
  work: () => Promise<T>,
): Promise<T> {
  let semaphore = connectionSemaphores.get(conn.id);
  if (!semaphore) {
    semaphore = new Semaphore(SINGLE_QUERY_CONCURRENCY_PER_CONNECTION);
    connectionSemaphores.set(conn.id, semaphore);
  }
  return semaphore.acquire(signal).then(async (release) => {
    try {
      return await work();
    } finally {
      release();
    }
  });
}

export async function runGuardedQuery(
  req: QueryRequest,
  { actor, signal }: { actor?: string; signal: AbortSignal },
): Promise<QueryResult> {
  const timezone = await requestTimezone();
  if (!Array.isArray(req.connections) || req.connections.length === 0) {
    throw new GuardError("At least one connection is required");
  }
  const conns = req.connections.map((name) => {
    const c = getConnection(name);
    if (!c) throw new GuardError(`Unknown connection: ${name}`);
    return c;
  });
  let dialect: SqlDialect;
  try {
    dialect = dialectForEngines(req.target, conns.map((c) => c.engine));
  } catch (e) {
    throw e instanceof DialectError ? new GuardError(e.message) : e;
  }

  const connectionIds = conns.map((c) => c.id);

  const cacheKey = req.cacheSeconds ? cacheKeyFor({ ...req, dialect }, connectionIds, timezone) : null;
  if (cacheKey) {
    const cached = getCached(cacheKey);
    if (cached) {
      logAudit({
        actor,
        action: "query_cached",
        sql: req.sql,
        connections: connectionIds,
        rowCount: cached.rowCount,
        durationMs: 0,
      });
      return cached;
    }
  }

  const guarded = guardSql(req.sql, dialect, { maxRows: req.maxRows });
  const started = Date.now();
  const execute = (exec: AbortSignal) =>
    req.target === "single"
      ? withConnectionPermit(conns[0], exec, () =>
          runSingle(conns[0], guarded.wrappedSql, guarded.cleanSql, exec, timezone),
        )
      : runFederated(conns, guarded.wrappedSql, guarded.cleanSql, exec, timezone, req.params);
  try {
    // Only coalescable when there's a cache key: that key is exactly the
    // "same query, same result" identity, and without one (an uncached
    // Explore run) a caller is asking for a fresh execution.
    const result = cacheKey ? await inFlight.run(cacheKey, signal, execute) : await execute(signal);
    logAudit({
      actor,
      action: req.target === "single" ? "query" : "federated_query",
      sql: guarded.cleanSql,
      connections: connectionIds,
      rowCount: result.rowCount,
      durationMs: result.durationMs,
    });
    if (cacheKey && req.cacheSeconds) setCached(cacheKey, result, req.cacheSeconds);
    return result;
  } catch (e) {
    logAudit({
      actor,
      action: req.target === "single" ? "query" : "federated_query",
      sql: guarded.cleanSql,
      connections: connectionIds,
      durationMs: Date.now() - started,
      error: e instanceof Error ? e.message : String(e),
    });
    throw e;
  }
}

async function runSingle(
  conn: NonNullable<ReturnType<typeof getConnection>>,
  wrappedSql: string,
  originalSql: string,
  signal: AbortSignal,
  timezone: string,
): Promise<QueryResult> {
  if (signal.aborted) throw new QueryCancelledError();
  const started = Date.now();
  const dialect = getDialect(conn.engine);
  using client = await getClient(conn, "read", timezone, { signal });
  try {
    const statements = dialect.beginReadOnly();
    for (const stmt of statements) {
      await client.query(stmt, undefined, { signal });
    }
    const res = await client.query(wrappedSql, undefined, { signal });
    await client.commit();
    const truncated = res.rows.length > MAX_ROWS;
    const rows = truncated ? res.rows.slice(0, MAX_ROWS) : res.rows;
    return {
      columns: res.fields.map((f) => {
        if (conn.engine === "mysql") {
          return { name: f.name, type: MYSQL_TYPES[f.columnType ?? 0] ?? `type:${f.columnType}` };
        }
        return { name: f.name, type: OID_TYPES[f.dataTypeID ?? 0] ?? `oid:${f.dataTypeID}` };
      }),
      rows,
      rowCount: rows.length,
      truncated,
      durationMs: Date.now() - started,
      connections: [conn.name],
      sql: originalSql,
    };
  } catch (e) {
    await client.rollback().catch(() => {});
    throw e;
  }
}
