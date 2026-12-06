import { range } from "@/lib/utils";
import { APP_SLUG } from "@/lib/brand";
import type { ConnectionConfig, DbEngine, QueryDialect, QueryRequest, QueryResult, QueryResultColumn, QueryTarget } from "@/lib/types";
import { guardSql, GuardError, MAX_ROWS, type GuardedSql } from "@/lib/guard/guard";
import { dialectForEngines, DialectError } from "@/lib/query-target";
import { SingleFlight } from "@/lib/single-flight";
import { createPermitSemaphore, type PermitSemaphore } from "@/lib/cache/semaphore";
import { createGlobal } from "@/lib/global";
import { SINGLE_QUERY_CONCURRENCY_PER_CONNECTION } from "@/config";
import { getConnection } from "@/lib/metadata/store";
import { logAudit } from "@/lib/metadata/audit";
import { getClient } from "@/app/api/database";
import { QueryCancelledError, type DBClient, type QueryResultField } from "@/app/api/database/pool/pools-helper";
import { runFederated } from "@/lib/federation/duckdb";
import { getDialect } from "@/app/api/database/registry";
import { cacheKeyFor, getCached, setCached } from "@/lib/query-cache";
import { requestTimezone } from "@/lib/timezone";
import { errorMessage } from "@/lib/errors";
import { logBatch } from "@/lib/logger";
import { Channel } from "@/lib/channel";
import { runMongoShell } from "@/app/api/database/mongo/shell";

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
  client: Pick<DBClient, "query">,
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

interface DialectRequest {
  target: QueryTarget;
  dialect: QueryDialect;
}

function resolveDialect(req: DialectRequest, conns: ConnectionConfig[]): QueryDialect {
  if (req.dialect === "mongo") {
    const [conn] = conns;
    if (req.target !== "single" || conns.length !== 1 || conn?.engine !== "mongo") {
      throw new GuardError("Native MongoDB queries need exactly one MongoDB connection");
    }
    return "mongo";
  }
  try {
    return dialectForEngines(
      req.target,
      conns.map((c) => c.engine),
    );
  } catch (e) {
    throw e instanceof DialectError ? new GuardError(e.message) : e;
  }
}

interface QueryExecutor {
  action: string;
  sql: string;
  run(signal: AbortSignal): Promise<QueryResult>;
}

function executorFor(req: QueryRequest, conns: ConnectionConfig[], dialect: QueryDialect, timezone: string): QueryExecutor {
  const primary = conns[0];
  if (!primary) throw new Error("No connection resolved for this query.");
  if (dialect === "mongo") {
    return {
      action: "mongo_query",
      sql: req.sql,
      run: (signal) =>
        withConnectionPermit(primary, signal, () => runMongoShell(primary, req.sql, { signal, timezone, maxRows: req.maxRows })),
    };
  }
  const guarded = guardSql(req.sql, dialect, { maxRows: req.maxRows, shape: req.shape });
  if (req.target !== "single") {
    return {
      action: "federated_query",
      sql: guarded.cleanSql,
      run: (signal) => runFederated(conns, guarded.wrappedSql, guarded.cleanSql, signal, timezone, req.params),
    };
  }
  return {
    action: "query",
    sql: guarded.cleanSql,
    run: (signal) =>
      withConnectionPermit(primary, signal, () => runSingle(primary, guarded.wrappedSql, guarded.cleanSql, signal, timezone, req.params)),
  };
}

export async function runGuardedQuery(req: QueryRequest, { actor, signal }: { actor?: string; signal: AbortSignal }): Promise<QueryResult> {
  const timezone = await requestTimezone();
  if (!Array.isArray(req.connections) || req.connections.length === 0) {
    throw new GuardError("At least one connection is required");
  }
  const conns = await resolveConnections(req.connections);
  const dialect = resolveDialect(req, conns);

  const connectionIds = conns.map((c) => c.id);

  const cacheKey = req.cacheSeconds ? cacheKeyFor({ ...req, dialect }, connectionIds, timezone) : null;
  const cached = cacheKey ? await getCached(cacheKey) : null;
  if (cached) logCachedHit(actor, req.sql, connectionIds, cached.result);
  if (cached && !cached.stale) return cached.result;

  const executor = executorFor(req, conns, dialect, timezone);
  const run = async (exec: AbortSignal) => {
    const started = Date.now();
    try {
      const result = cacheKey ? await inFlight.run(cacheKey, exec, executor.run) : await executor.run(exec);
      logAudit({
        ...(actor !== undefined && { actor }),
        action: executor.action,
        sql: executor.sql,
        connections: connectionIds,
        rowCount: result.rowCount,
        durationMs: result.durationMs,
      });
      if (cacheKey && req.cacheSeconds) setCached(cacheKey, result, req.cacheSeconds);
      return result;
    } catch (e) {
      logAudit({
        ...(actor !== undefined && { actor }),
        action: executor.action,
        sql: executor.sql,
        connections: connectionIds,
        durationMs: Date.now() - started,
        error: errorMessage(e),
      });
      throw e;
    }
  };

  if (!cached) return run(signal);
  void run(new AbortController().signal).catch(() => {});
  return cached.result;
}

export interface ExplainOptions {
  signal: AbortSignal;
}

export async function explainGuardedQuery(req: QueryRequest, { signal }: ExplainOptions): Promise<boolean> {
  const conns = await resolveConnections(req.connections);
  const dialect = resolveDialect(req, conns);
  const [primary] = conns;
  if (!primary || req.target !== "single" || (dialect !== "postgres" && dialect !== "mysql")) return false;
  const { wrappedSql } = guardSql(req.sql, dialect, { maxRows: 1 });
  const timezone = await requestTimezone();
  await withConnectionPermit(primary, signal, async () => {
    using client = await getClient(primary, "read", timezone, { signal });
    try {
      for (const stmt of getDialect(primary.engine).beginReadOnly()) await client.query(stmt, undefined, { signal });
      await client.query(`EXPLAIN ${wrappedSql}`, req.params, { signal });
    } finally {
      await client.rollback().catch(() => {});
    }
  });
  return true;
}

function logCachedHit(actor: string | undefined, sql: string, connectionIds: string[], result: QueryResult): void {
  logAudit({
    ...(actor !== undefined && { actor }),
    action: "query_cached",
    sql,
    connections: connectionIds,
    rowCount: result.rowCount,
    durationMs: 0,
  });
}

async function runSingle(
  conn: ConnectionConfig,
  wrappedSql: string,
  originalSql: string,
  signal: AbortSignal,
  timezone: string,
  params?: unknown[],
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
    const res = await client.query(wrappedSql, params, { signal });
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
  dialect: QueryDialect;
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
  dialect: QueryDialect;
  guarded: GuardedSql;
}

function guardFor(sql: string, dialect: QueryDialect): GuardedSql {
  return dialect === "mongo" ? { cleanSql: sql.trim(), wrappedSql: sql } : guardSql(sql, dialect);
}

type EmitBatchResult = (result: BatchResultItem) => void;

export async function* runGuardedQueryBatch(
  queries: BatchQuerySpec[],
  { actor, signal }: { actor?: string; signal: AbortSignal },
): AsyncGenerator<BatchResultItem> {
  const started = Date.now();
  const timezone = await requestTimezone();
  const prepared: PreparedBatchQuery[] = [];
  const stale = new Map<string, PreparedBatchQuery>();
  let cachedCount = 0;

  for (const spec of queries) {
    try {
      if (!Array.isArray(spec.connections) || spec.connections.length === 0) {
        throw new GuardError("At least one connection is required");
      }
      const conns = await resolveConnections(spec.connections);
      const dialect = resolveDialect(spec, conns);
      const connectionIds = conns.map((c) => c.id);
      const cacheKey = spec.cacheSeconds ? cacheKeyFor({ ...spec, dialect }, connectionIds, timezone) : null;
      const cached = cacheKey ? await getCached(cacheKey) : null;
      if (cached) {
        logCachedHit(actor, spec.sql, connectionIds, cached.result);
        cachedCount++;
        yield { id: spec.id, result: cached.result, error: undefined };
        if (cached.stale) stale.set(cacheKey!, { spec, conns, cacheKey, dialect, guarded: guardFor(spec.sql, dialect) });
        continue;
      }
      prepared.push({ spec, conns, cacheKey, dialect, guarded: guardFor(spec.sql, dialect) });
    } catch (e) {
      yield { id: spec.id, result: undefined, error: errorMessage(e) };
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

  refreshInBackground([...stale.values()], actor);

  const duplicatesById = new Map(
    byDedupKey
      .values()
      .filter((group) => group.length > 0)
      .map((group) => [group[0]!.spec.id, group]),
  );
  const leaders: PreparedBatchQuery[] = [];
  const followers: Promise<void>[] = [];
  const ownFlights = new Map<string, LeaderFlight>();
  const channel = new Channel<BatchResultItem>();
  const emitted = new Set<string>();
  const emit: EmitBatchResult = (r) => {
    if (emitted.has(r.id)) return;
    emitted.add(r.id);
    for (const item of duplicatesById.get(r.id) ?? []) channel.push({ ...r, id: item.spec.id });
    const own = ownFlights.get(r.id);
    if (!own) return;
    own.flight.resolve(r);
    if (batchFlights.get(own.cacheKey) === own.flight.promise) batchFlights.delete(own.cacheKey);
  };

  for (const p of unique) {
    const running = p.cacheKey ? batchFlights.get(p.cacheKey) : undefined;
    if (running) {
      followers.push(running.then((r) => (r.error ? runPreparedQueries([p], actor, signal, emit) : emit({ ...r, id: p.spec.id }))));
      continue;
    }
    leaders.push(p);
    if (!p.cacheKey) continue;
    const flight = Promise.withResolvers<BatchResultItem>();
    ownFlights.set(p.spec.id, { cacheKey: p.cacheKey, flight });
    batchFlights.set(p.cacheKey, flight.promise);
  }

  const work = Promise.all([runPreparedQueries(leaders, actor, signal, emit), ...followers]).finally(() => channel.end());
  yield* channel;
  await work;

  logBatch({
    ...(actor !== undefined && { actor }),
    total: queries.length,
    cached: cachedCount,
    deduped: prepared.length - leaders.length,
    connections: new Set(leaders.map((p) => p.conns[0]?.id)).size,
    maxLaneSize: Math.max(
      0,
      ...Map.groupBy(leaders, (p) => p.conns[0]?.id)
        .values()
        .map((group) => group.length),
    ),
    durationMs: Date.now() - started,
  });
}

interface LeaderFlight {
  cacheKey: string;
  flight: PromiseWithResolvers<BatchResultItem>;
}

const batchFlights = createGlobal("execute.batch-flights", () => new Map<string, Promise<BatchResultItem>>());

const backgroundRefreshes = createGlobal("execute.background-refreshes", () => new Set<string>());

function refreshInBackground(items: PreparedBatchQuery[], actor: string | undefined): void {
  const due = items.filter((p) => p.cacheKey && !backgroundRefreshes.has(p.cacheKey) && !batchFlights.has(p.cacheKey));
  if (due.length === 0) return;
  for (const p of due) backgroundRefreshes.add(p.cacheKey!);
  void runPreparedQueries(due, actor, new AbortController().signal, () => {}).finally(() => {
    for (const p of due) backgroundRefreshes.delete(p.cacheKey!);
  });
}

async function runPreparedQueries(items: PreparedBatchQuery[], actor: string | undefined, signal: AbortSignal, emit: EmitBatchResult) {
  const singleByConnection = Map.groupBy(
    items.filter((p) => p.spec.target === "single" && p.dialect !== "mongo" && p.conns[0]?.id),
    (p) => p.conns[0]!.id,
  );
  const groupWork = singleByConnection.values().flatMap((group) => {
    const conn = group[0]!.conns[0]!;
    const queue = [...group];
    return range(0, Math.min(group.length, SINGLE_QUERY_CONCURRENCY_PER_CONNECTION)).map(() =>
      withConnectionPermit(conn, signal, () => runQueueOnClient(conn, queue, actor, signal, emit)),
    );
  });
  const federatedWork = items
    .filter((p) => p.spec.target === "federated")
    .map((p) =>
      runStandalone(p, actor, "federated_query", (timezone) =>
        runFederated(p.conns, p.guarded.wrappedSql, p.guarded.cleanSql, signal, timezone),
      ).then(emit),
    );
  const mongoWork = items
    .filter((p) => p.dialect === "mongo" && p.conns[0])
    .map((p) => {
      const conn = p.conns[0]!;
      return runStandalone(p, actor, "mongo_query", (timezone) =>
        withConnectionPermit(conn, signal, () => runMongoShell(conn, p.spec.sql, { signal, timezone })),
      ).then(emit);
    });

  const settled = await Promise.allSettled([...groupWork, ...federatedWork, ...mongoWork]);
  const failure = settled.find((s) => s.status === "rejected");
  const message = signal.aborted ? "Query cancelled" : failure ? errorMessage(failure.reason) : "Query did not run";
  for (const p of items) emit({ id: p.spec.id, result: undefined, error: message });
}

async function runStandalone(
  p: PreparedBatchQuery,
  actor: string | undefined,
  action: string,
  execute: (timezone: string) => Promise<QueryResult>,
): Promise<BatchResultItem> {
  const started = Date.now();
  const connectionIds = p.conns.map((c) => c.id);
  try {
    const result = await execute(await requestTimezone());
    if (p.cacheKey && p.spec.cacheSeconds) setCached(p.cacheKey, result, p.spec.cacheSeconds);
    logAudit({
      ...(actor !== undefined && { actor }),
      action,
      sql: p.guarded.cleanSql,
      connections: connectionIds,
      rowCount: result.rowCount,
      durationMs: result.durationMs,
    });
    return { id: p.spec.id, result, error: undefined };
  } catch (e) {
    const message = errorMessage(e);
    logAudit({
      ...(actor !== undefined && { actor }),
      action,
      sql: p.guarded.cleanSql,
      connections: connectionIds,
      durationMs: Date.now() - started,
      error: message,
    });
    return { id: p.spec.id, result: undefined, error: message };
  }
}

const SAVEPOINT_PREFIX = `${APP_SLUG.replaceAll("-", "_")}_batch_`;

async function runQueueOnClient(
  conn: ConnectionConfig,
  queue: PreparedBatchQuery[],
  actor: string | undefined,
  signal: AbortSignal,
  emit: EmitBatchResult,
): Promise<void> {
  let current: PreparedBatchQuery | undefined;
  const failRemaining = (message: string) => {
    for (const item of [...(current ? [current] : []), ...queue.splice(0)]) emit({ id: item.spec.id, result: undefined, error: message });
  };
  if (signal.aborted) return failRemaining("Query cancelled");
  try {
    const timezone = await requestTimezone();
    const dialect = getDialect(conn.engine);
    using client = await getClient(conn, "read", timezone, { signal });
    try {
      for (const stmt of dialect.beginReadOnly()) await client.query(stmt, undefined, { signal });
      let index = 0;
      while ((current = queue.shift())) {
        const savepoint = dialect.supportsSavepoints ? `${SAVEPOINT_PREFIX}${index++}` : null;
        emit(await runQueuedItem(client, conn, current, savepoint, actor, signal));
        current = undefined;
      }
      await client.commit();
    } catch (e) {
      await client.rollback().catch(() => {});
      throw e;
    }
  } catch (e) {
    failRemaining(errorMessage(e));
  }
}

async function runQueuedItem(
  client: DBClient,
  conn: ConnectionConfig,
  item: PreparedBatchQuery,
  savepoint: string | null,
  actor: string | undefined,
  signal: AbortSignal,
): Promise<BatchResultItem> {
  const started = Date.now();
  try {
    if (savepoint) await client.query(`SAVEPOINT ${savepoint}`, undefined, { signal });
    const res = await client.query(item.guarded.wrappedSql, undefined, { signal });
    if (savepoint) await client.query(`RELEASE SAVEPOINT ${savepoint}`, undefined, { signal });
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
    return { id: item.spec.id, result, error: undefined };
  } catch (e) {
    if (savepoint) await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`, undefined, { signal }).catch(() => {});
    const message = errorMessage(e);
    logAudit({
      ...(actor !== undefined && { actor }),
      action: "query",
      sql: item.guarded.cleanSql,
      connections: [conn.id],
      durationMs: Date.now() - started,
      error: message,
    });
    return { id: item.spec.id, result: undefined, error: message };
  }
}
