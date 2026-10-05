import { randomUUID } from "node:crypto";
import { LRUCache } from "lru-cache";
import { supportsSchemas, type AbortOptions, type ConnectionCatalog, type ConnectionConfig, type TableInfo } from "@/lib/types";
import { effectiveKey } from "@/lib/introspect/heuristics";
import { resolveTableOverride } from "@/lib/introspect/overrides";
import { getConnection, listTableOverridesForConnection } from "@/lib/metadata/store";
import { getDialect } from "@/app/api/database/registry";
import { range } from "@/lib/utils";
import { getClient } from "@/app/api/database";
import { matchTargetFor, buildMatchClause, matchesTerm, buildEnumSets, type EnumSets } from "@/lib/data/search-match";
import { primaryKeyColumnsFor } from "@/app/api/data/crud";
import { withTimeout } from "@/lib/timeout";
import { requestTimezone } from "@/lib/timezone";

export interface GlobalSearchHit {
  connection: string;
  schema: string | undefined;
  table: string;
  matchedColumn: string;
  value: string;
  pk: Record<string, unknown>;
}

export interface GlobalSearchResult {
  hits: GlobalSearchHit[];
  scannedTables: number;
  skippedTables: number;
  partial: boolean;
}

const PER_TABLE_LIMIT = 5;
const TOTAL_HIT_LIMIT = 50;
const CONCURRENCY = 8;

interface SearchTarget {
  conn: ConnectionConfig;
  schemaName: string | undefined;
  table: TableInfo;
  enumSets: EnumSets;
}

const sessions = new LRUCache<string, SearchTarget[]>({ max: 500, ttl: 10 * 60_000 });

interface SearchSession {
  sessionId: string;
  scannedTables: number;
}

interface TaskResults<T> {
  results: T[];
  skipped: number;
}

export function invalidateSearchTargets(): void {
  sessions.clear();
}

async function resolveSearchTargets(connections: ConnectionCatalog[]): Promise<SearchTarget[]> {
  const targets: SearchTarget[] = [];
  for (const cc of connections) {
    if (cc.error) continue;
    const conn = await getConnection(cc.connectionId);
    if (!conn) continue;
    const overrides = await listTableOverridesForConnection(cc.connectionId);
    const hasSchemas = supportsSchemas(cc.engine);
    for (const schema of cc.schemas) {
      for (const table of schema.tables) {
        const ov = resolveTableOverride(overrides, cc.connectionId, schema.name, table.name);
        if (ov?.searchable === false) continue;
        targets.push({ conn, schemaName: hasSchemas ? schema.name : undefined, table, enumSets: buildEnumSets(table) });
      }
    }
  }
  return targets;
}

export async function createSearchSession(connections: ConnectionCatalog[]): Promise<SearchSession> {
  const targets = await resolveSearchTargets(connections);
  const sessionId = randomUUID();
  sessions.set(sessionId, targets);
  return { sessionId, scannedTables: targets.length };
}

async function searchOneTable(
  conn: ConnectionConfig,
  schemaName: string | undefined,
  table: TableInfo,
  term: string,
  enumSets: EnumSets,
  opts: AbortOptions,
): Promise<GlobalSearchHit[]> {
  const key = effectiveKey(table);
  if (key.length === 0) return [];

  const target = matchTargetFor(table, term, await primaryKeyColumnsFor(conn, table), enumSets);
  if (target.columns.length === 0) return [];

  if (conn.engine === "mongo") {
    const { searchOneMongoCollection } = await import("@/app/api/database/mongo/search");
    const hits = await searchOneMongoCollection(conn, table, key, target, term, PER_TABLE_LIMIT);
    return hits.map((h) => ({ connection: conn.name, schema: schemaName, table: table.name, ...h }));
  }

  const dialect = getDialect(conn.engine);
  const values: unknown[] = [];
  const whereSql = buildMatchClause(target, term, values, dialect);
  const fqtn = dialect.supportsSchemas
    ? `${dialect.quoteIdent(table.schema)}.${dialect.quoteIdent(table.name)}`
    : dialect.quoteIdent(table.name);
  const selectCols = [...new Set([...key, ...target.columns.map((c) => c.col.name)])];
  const sql = `SELECT ${selectCols.map((c) => dialect.quoteIdent(c)).join(", ")} FROM ${fqtn} WHERE ${whereSql} LIMIT ${PER_TABLE_LIMIT}`;

  using client = await getClient(conn, "read", await requestTimezone(), opts);
  const res = await client.query(sql, values, opts);
  return res.rows.map((row) => {
    const pk: Record<string, unknown> = {};
    for (const k of key) pk[k] = row[k];
    const matchedColumn =
      target.columns.find(({ col, mode }) => matchesTerm(String(row[col.name] ?? ""), term, mode))?.col.name ??
      target.columns[0]?.col.name ??
      "";
    return {
      connection: conn.name,
      schema: schemaName,
      table: table.name,
      matchedColumn,
      value: String(row[matchedColumn] ?? ""),
      pk,
    };
  });
}

async function runWithBudget<T>(
  tasks: (() => Promise<T[]>)[],
  concurrency: number,
  deadline: number,
  signal: AbortSignal,
): Promise<TaskResults<T>> {
  const results: T[] = [];
  let skipped = 0;
  let i = 0;
  async function worker() {
    while (i < tasks.length) {
      if (Date.now() >= deadline || signal.aborted) {
        skipped += tasks.length - i;
        i = tasks.length;
        return;
      }
      const task = tasks[i++];
      if (!task) continue;
      const remaining = deadline - Date.now();
      try {
        results.push(...(await withTimeout(task(), remaining, "search timeout", { signal })));
      } catch {
        skipped++;
      }
    }
  }
  await Promise.all(range(0, Math.min(concurrency, tasks.length)).map(() => worker()));
  return { results, skipped };
}

export async function runGlobalSearch(
  connections: ConnectionCatalog[],
  term: string,
  sessionId: string | undefined,
  budgetMs = 6000,
  signal: AbortSignal,
): Promise<GlobalSearchResult> {
  const deadline = Date.now() + budgetMs;
  const targets = (sessionId ? sessions.get(sessionId) : undefined) ?? (await resolveSearchTargets(connections));
  const tasks = targets.map((t) => () => searchOneTable(t.conn, t.schemaName, t.table, term, t.enumSets, { signal }));

  const { results, skipped } = await runWithBudget(tasks, CONCURRENCY, deadline, signal);
  return {
    hits: results.slice(0, TOTAL_HIT_LIMIT),
    scannedTables: targets.length,
    skippedTables: skipped,
    partial: skipped > 0,
  };
}
