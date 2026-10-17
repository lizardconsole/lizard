import { range } from "@/lib/utils";
import type { ConnectionConfig, DbEngine, QueryRequest, QueryResult, QueryResultColumn, QueryTarget, SqlDialect } from "@/lib/types";
import { guardSql, GuardError, MAX_ROWS, type GuardedSql } from "@/lib/guard/guard";
import { dialectForEngines, DialectError } from "@/lib/query-target";
import { SingleFlight } from "@/lib/single-flight";
import { createPermitSemaphore, type PermitSemaphore } from "@/lib/cache/semaphore";
import { createGlobal } from "@/lib/global";
import { SINGLE_QUERY_CONCURRENCY_PER_CONNECTION } from "@/config";
import { getConnection, logAudit } from "@/lib/metadata/store";
import { getClient } from "@/app/api/database";
import { QueryCancelledError, type DbClient, type QueryResultField } from "@/app/api/database/pool/pools-helper";
import { runFederated } from "@/lib/federation/duckdb";
import { getDialect } from "@/app/api/database/registry";
import { cacheKeyFor, getCached, setCached } from "@/lib/query-cache";
import { requestTimezone } from "@/lib/timezone";
import { errorMessage } from "@/lib/errors";
import { logBatch } from "@/lib/logger";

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

type PgProvenanceMap = Map<string, { schema: string; table: string; column: string }>;

function resultColumns(engine: DbEngine, fields: QueryResultField[], pgProvenance?: PgProvenanceMap): QueryResultColumn[] {
  return fields.map((f) => {
    if (engine === "mysql") {
      return {
        name: f.name,
        type: MYSQL_TYPES[f.columnType ?? 0] ?? `type:${f.columnType}`,
        ...(f.sourceTable && { sourceTable: f.sourceTable }),
        ...(f.sourceColumn && { sourceColumn: f.sourceColumn }),
      };
    }
    const provenance = f.tableID && f.columnID ? pgProvenance?.get(`${f.tableID}:${f.columnID}`) : undefined;
    return {
      name: f.name,
      type: OID_TYPES[f.dataTypeID ?? 0] ?? `oid:${f.dataTypeID}`,
      ...(provenance && { sourceSchema: provenance.schema, sourceTable: provenance.table, sourceColumn: provenance.column }),
    };
  });
}

async function resolvePgProvenance(
  client: Pick<DbClient, "query">,
  fields: QueryResultField[],
  signal: AbortSignal,
): Promise<PgProvenanceMap> {
  const pairs = new Map<string, [number, number]>();
  for (const f of fields) {
    if (f.tableID && f.columnID) pairs.set(`${f.tableID}:${f.columnID}`, [f.tableID, f.columnID]);
  }
  if (pairs.size === 0) return new Map();
  const tableIds = pairs
    .values()
    .map(([t]) => t)
    .toArray();
  const colNums = pairs
    .values()
    .map(([, c]) => c)
    .toArray();
  const sql = `
    SELECT a.attrelid AS table_oid, a.attnum AS col_num, n.nspname AS schema_name, c.relname AS table_name, a.attname AS column_name
    FROM unnest($1::oid[], $2::int2[]) AS t(attrelid, attnum)
    JOIN pg_attribute a ON a.attrelid = t.attrelid AND a.attnum = t.attnum
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
  `;
  try {
    const res = await client.query(sql, [tableIds, colNums], { signal });
    const map: PgProvenanceMap = new Map();
    for (const row of res.rows as ColumnLocationRow[]) {
      map.set(`${row.table_oid}:${row.col_num}`, { schema: row.schema_name, table: row.table_name, column: row.column_name });
    }
    return map;
  } catch {
    return new Map();
  }
}

const inFlight = new SingleFlight<QueryResult>();

const connectionSemaphores = createGlobal("execute.connection-semaphores", () => new Map<string, PermitSemaphore>());

interface ColumnLocationRow {
  table_oid: number;
  col_num: number;
  schema_name: string;
  table_name: string;
  column_name: string;
}

interface ConnectionIdentity {
  id: string;
}

function withConnectionPermit<T>(conn: ConnectionIdentity, signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  const semaphore =
    connectionSemaphores.get(conn.id) ?? createPermitSemaphore(`connection:${conn.id}`, SINGLE_QUERY_CONCURRENCY_PER_CONNECTION);
  connectionSemaphores.set(conn.id, semaphore);
  return semaphore.acquire(signal).then(async (release) => {
    try {
      return await work();
    } finally {
      release();
    }
  });
}

async function resolveConnections(names: string[]): Promise<ConnectionConfig[]> {
  const conns: ConnectionConfig[] = [];
  for (const name of names) {
    const c = await getConnection(name);
    if (!c) throw new GuardError(`Unknown connection: ${name}`);
    conns.push(c);
  }
  return conns;
}

export async function runGuardedQuery(req: QueryRequest, { actor, signal }: { actor?: string; signal: AbortSignal }): Promise<QueryResult> {
  const timezone = await requestTimezone();
  if (!Array.isArray(req.connections) || req.connections.length === 0) {
    throw new GuardError("At least one connection is required");
  }
  const conns = await resolveConnections(req.connections);
  let dialect: SqlDialect;
  try {
    dialect = dialectForEngines(
      req.target,
      conns.map((c) => c.engine),
    );
  } catch (e) {
    throw e instanceof DialectError ? new GuardError(e.message) : e;
  }

  const connectionIds = conns.map((c) => c.id);

  const cacheKey = req.cacheSeconds ? cacheKeyFor({ ...req, dialect }, connectionIds, timezone) : null;
  if (cacheKey) {
    const cached = await getCached(cacheKey);
    if (cached) {
      logAudit({
        ...(actor !== undefined && { actor }),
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
  const execute = (exec: AbortSignal) => {
    if (req.target !== "single") {
      return runFederated(conns, guarded.wrappedSql, guarded.cleanSql, exec, timezone, req.params);
    }
    const primary = conns[0];
    if (!primary) throw new Error("No connection resolved for this query.");
    return withConnectionPermit(primary, exec, () => runSingle(primary, guarded.wrappedSql, guarded.cleanSql, exec, timezone));
  };
  try {
    const result = cacheKey ? await inFlight.run(cacheKey, signal, execute) : await execute(signal);
    logAudit({
      ...(actor !== undefined && { actor }),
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
      ...(actor !== undefined && { actor }),
      action: req.target === "single" ? "query" : "federated_query",
      sql: guarded.cleanSql,
      connections: connectionIds,
      durationMs: Date.now() - started,
      error: errorMessage(e),
    });
    throw e;
  }
}

async function runSingle(
  conn: ConnectionConfig,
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
    const pgProvenance = conn.engine === "postgres" ? await resolvePgProvenance(client, res.fields, signal) : undefined;
    return {
      columns: resultColumns(conn.engine, res.fields, pgProvenance),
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

export interface BatchQuerySpec {
  id: string;
  target: QueryTarget;
  connections: string[];
  sql: string;
  dialect: SqlDialect;
  cacheSeconds?: number;
}

export interface BatchResultItem {
  id: string;
  result: QueryResult | undefined;
  error: string | undefined;
}

interface PreparedBatchQuery {
  spec: BatchQuerySpec;
  conns: ConnectionConfig[];
  cacheKey: string | null;
  guarded: GuardedSql;
}

function splitIntoLanes<T>(items: T[], maxLanes: number): T[][] {
  const laneCount = Math.min(items.length, maxLanes);
  const lanes: T[][] = range(0, laneCount).map(() => []);
  items.forEach((item, i) => lanes[i % laneCount]?.push(item));
  return lanes;
}

export async function runGuardedQueryBatch(
  queries: BatchQuerySpec[],
  { actor, signal }: { actor?: string; signal: AbortSignal },
): Promise<BatchResultItem[]> {
  const started = Date.now();
  const timezone = await requestTimezone();
  const results: BatchResultItem[] = [];
  const prepared: PreparedBatchQuery[] = [];
  let cachedCount = 0;

  for (const spec of queries) {
    try {
      if (!Array.isArray(spec.connections) || spec.connections.length === 0) {
        throw new GuardError("At least one connection is required");
      }
      const conns = await resolveConnections(spec.connections);
      let dialect: SqlDialect;
      try {
        dialect = dialectForEngines(
          spec.target,
          conns.map((c) => c.engine),
        );
      } catch (e) {
        throw e instanceof DialectError ? new GuardError(e.message) : e;
      }
      const connectionIds = conns.map((c) => c.id);
      const cacheKey = spec.cacheSeconds ? cacheKeyFor({ ...spec, dialect }, connectionIds, timezone) : null;
      const cached = cacheKey ? await getCached(cacheKey) : null;
      if (cached) {
        logAudit({
          ...(actor !== undefined && { actor }),
          action: "query_cached",
          sql: spec.sql,
          connections: connectionIds,
          rowCount: cached.rowCount,
          durationMs: 0,
        });
        cachedCount++;
        results.push({ id: spec.id, result: cached, error: undefined });
        continue;
      }
      const guarded = guardSql(spec.sql, dialect);
      prepared.push({ spec, conns, cacheKey, guarded });
    } catch (e) {
      results.push({ id: spec.id, result: undefined, error: errorMessage(e) });
    }
  }

  const byDedupKey = Map.groupBy(prepared, (p) =>
    JSON.stringify({
      target: p.spec.target,
      connections: p.conns.map((c) => c.id),
      sql: p.guarded.cleanSql,
      dialect: p.spec.dialect,
    }),
  );
  const unique = byDedupKey
    .values()
    .flatMap((group) => group.slice(0, 1))
    .toArray();

  const federated = unique.filter((p) => p.spec.target === "federated");
  const single = unique.filter((p) => p.spec.target === "single");

  const singleByConnection = Map.groupBy(
    single.filter((p) => p.conns[0]?.id),
    (p) => p.conns[0]!.id,
  );

  const lanesByConnection = singleByConnection
    .values()
    .map((group) => splitIntoLanes(group, SINGLE_QUERY_CONCURRENCY_PER_CONNECTION))
    .toArray();
  const groupWork = lanesByConnection.flatMap((lanes) =>
    lanes.flatMap((lane) => {
      const conn = lane[0]?.conns[0];
      if (!conn) return [];
      return [withConnectionPermit(conn, signal, () => runGroupOnClient(conn, lane, actor, signal))];
    }),
  );
  const federatedWork = federated.map((p) => runSingleFederated(p, actor, signal));

  const settled = await Promise.all([...groupWork, ...federatedWork]);
  const byRepresentativeId = new Map(settled.flat().map((r) => [r.id, r]));
  for (const group of byDedupKey.values()) {
    const head = group[0];
    if (!head) continue;
    const r = byRepresentativeId.get(head.spec.id);
    if (!r) continue;
    for (const item of group) results.push({ id: item.spec.id, result: r.result, error: r.error });
  }

  logBatch({
    ...(actor !== undefined && { actor }),
    total: queries.length,
    cached: cachedCount,
    deduped: prepared.length - unique.length,
    connections: singleByConnection.size + federated.length,
    maxLaneSize: Math.max(0, ...lanesByConnection.flat().map((lane) => lane.length)),
    durationMs: Date.now() - started,
  });

  const order = new Map(queries.map((q, i) => [q.id, i]));
  return results.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
}

async function runSingleFederated(p: PreparedBatchQuery, actor: string | undefined, signal: AbortSignal): Promise<BatchResultItem[]> {
  const started = Date.now();
  const connectionIds = p.conns.map((c) => c.id);
  try {
    const timezone = await requestTimezone();
    const result = await runFederated(p.conns, p.guarded.wrappedSql, p.guarded.cleanSql, signal, timezone);
    if (p.cacheKey && p.spec.cacheSeconds) setCached(p.cacheKey, result, p.spec.cacheSeconds);
    logAudit({
      ...(actor !== undefined && { actor }),
      action: "federated_query",
      sql: p.guarded.cleanSql,
      connections: connectionIds,
      rowCount: result.rowCount,
      durationMs: result.durationMs,
    });
    return [{ id: p.spec.id, result, error: undefined }];
  } catch (e) {
    const message = errorMessage(e);
    logAudit({
      ...(actor !== undefined && { actor }),
      action: "federated_query",
      sql: p.guarded.cleanSql,
      connections: connectionIds,
      durationMs: Date.now() - started,
      error: message,
    });
    return [{ id: p.spec.id, result: undefined, error: message }];
  }
}

async function runGroupOnClient(
  conn: ConnectionConfig,
  items: PreparedBatchQuery[],
  actor: string | undefined,
  signal: AbortSignal,
): Promise<BatchResultItem[]> {
  if (signal.aborted) return items.map((i) => ({ id: i.spec.id, result: undefined, error: "Query cancelled" }));
  const timezone = await requestTimezone();
  const dialect = getDialect(conn.engine);
  const out: BatchResultItem[] = [];
  using client = await getClient(conn, "read", timezone, { signal });
  try {
    const statements = dialect.beginReadOnly();
    for (const stmt of statements) await client.query(stmt, undefined, { signal });

    for (const [i, item] of items.entries()) {
      const savepoint = `lizard_batch_${i}`;
      const started = Date.now();
      try {
        await client.query(`SAVEPOINT ${savepoint}`, undefined, { signal });
        const res = await client.query(item.guarded.wrappedSql, undefined, { signal });
        await client.query(`RELEASE SAVEPOINT ${savepoint}`, undefined, { signal });
        const truncated = res.rows.length > MAX_ROWS;
        const rows = truncated ? res.rows.slice(0, MAX_ROWS) : res.rows;
        const result: QueryResult = {
          columns: resultColumns(conn.engine, res.fields),
          rows,
          rowCount: rows.length,
          truncated,
          durationMs: Date.now() - started,
          connections: [conn.name],
          sql: item.guarded.cleanSql,
        };
        if (item.cacheKey && item.spec.cacheSeconds) setCached(item.cacheKey, result, item.spec.cacheSeconds);
        logAudit({
          ...(actor !== undefined && { actor }),
          action: "query",
          sql: item.guarded.cleanSql,
          connections: [conn.id],
          rowCount: result.rowCount,
          durationMs: result.durationMs,
        });
        out.push({ id: item.spec.id, result, error: undefined });
      } catch (e) {
        await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`, undefined, { signal }).catch(() => {});
        const message = errorMessage(e);
        logAudit({
          ...(actor !== undefined && { actor }),
          action: "query",
          sql: item.guarded.cleanSql,
          connections: [conn.id],
          durationMs: Date.now() - started,
          error: message,
        });
        out.push({ id: item.spec.id, result: undefined, error: message });
      }
    }
    await client.commit();
  } catch (e) {
    await client.rollback().catch(() => {});
    const message = errorMessage(e);
    const done = new Set(out.map((o) => o.id));
    for (const item of items) {
      if (!done.has(item.spec.id)) out.push({ id: item.spec.id, result: undefined, error: message });
    }
  }
  return out;
}
