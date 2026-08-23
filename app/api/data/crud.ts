// Data/CRUD service. Identifier safety model: every schema/table/column name
// must exist in the introspected catalog before it is quoted into SQL, and all
// values are parameterized. Writes go through the connection's write role
// inside a transaction and always target exactly one connection.
import {
  supportsSchemas,
  type ConnectionConfig,
  type FkLabels,
  type TableInfo,
  type ColumnInfo,
  type RowListResponse,
} from "@/lib/types";
import { isSmallTable, isRowEstimateKnown } from "@/lib/row-estimate";
import { EXACT_COUNT_ROW_LIMIT } from "@/config/database";
import { vfkMatchesSource, resolveToSchema } from "@/lib/introspect/virtual-fk";
import { fkLabelKey, fkLabelFor, FK_KEY_SEP } from "@/lib/data/fk-labels";
import { createRowWriter } from "@/lib/exports/writers";
import { EXPORT_ROW_LIMIT, EXPORT_CHUNK_SIZE } from "@/config";
import { findUpdatedAtColumn, effectiveKey, promoteColumns, hasColumn, findColumn } from "@/lib/introspect/heuristics";
import { getClient } from "../database";
import { NEVER_ABORTED } from "@/lib/timeout";
import { getDialect } from "@/app/api/database/registry";
import type { Dialect } from "@/app/api/database/driver";
import {
  getConnection,
  getColumnOverrides,
  listTableOverridesForConnection,
  listVirtualFksForConnection,
  logAudit,
} from "@/lib/metadata/store";
import { resolveTableOverride } from "@/lib/introspect/overrides";
import { getConnectionCatalog } from "@/lib/introspect/catalog";
import { guessDisplayColumn } from "@/lib/introspect/heuristics";
import { buildFilterClause, escapeLike, type FilterCondition, type Combinator } from "@/lib/data/filters";
import { renderColumnRef, renderSelectItem } from "@/lib/data/column-sql";
import { matchTargetFor, buildMatchClause } from "@/lib/data/search-match";
import { requestTimezone } from "@/lib/timezone";
import { getPath } from "@/lib/utils";

export class CrudError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "CrudError";
    this.status = status;
  }
}

export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

// Back-compat alias — the rich condition type lives in lib/data/filters.
export type Filter = FilterCondition;

// Trailing options rather than a positional `signal`. These functions already
// carry optional/defaulted parameters, and a required argument can't follow
// those — so as a positional it had to be `signal?`, which a caller could drop
// with no type error, silently leaving a per-keystroke scan running after the
// client had gone.
export interface QueryOptions {
  signal: AbortSignal;
}

export interface ListParams {
  connection: string;
  schema: string | undefined;
  table: string;
  page: number;
  pageSize: number;
  sort?: string;
  sortDir?: "asc" | "desc";
  filters?: FilterCondition[];
  combinator?: Combinator;
  search?: string; // full-text search across text-like columns (only for small tables)
  // What the client actually renders. The structurally-required columns are
  // added server-side (see selectColumnsFor) — the client can't be trusted to
  // remember the key, the sort, or a polymorphic FK's discriminator.
  columns?: string[];
}

// Builds the search WHERE clause for `params.search` — indexed columns only
// (see lib/data/search-match.ts), so there's no row-count gate here anymore:
// unlike a full-column ILIKE scan, an indexed lookup doesn't get slower as
// the table grows.
function searchClauseFor(
  conn: ConnectionConfig,
  table: TableInfo,
  term: string,
  values: unknown[],
  dialect: Dialect,
): string {
  const target = matchTargetFor(table, term, primaryKeyColumnsFor(conn, table));
  // No indexed column can possibly match this term (shape mismatch, or an
  // enum whose members it isn't one of) — that means zero rows match, not
  // "no filter": an empty clause here would fall out of the `[filterClause,
  // searchClause].filter(Boolean)` join in listRows/exportRows and silently
  // return the whole unfiltered table for what the user typed as a search.
  if (target.columns.length === 0) return "1 = 0";
  return buildMatchClause(target, term, values, dialect);
}

export async function resolveTable(connectionName: string, schema: string | undefined, table: string) {
  const conn = getConnection(connectionName);
  if (!conn) throw new CrudError(`Unknown connection: ${connectionName}`, 404);
  if (conn.disabled) throw new CrudError(`Connection "${connectionName}" is disabled`, 403);
  const catalog = await getConnectionCatalog(conn);
  if (catalog.error) throw new CrudError(`Connection error: ${catalog.error}`, 502);
  const targetSchema = schema || (supportsSchemas(conn.engine) ? "public" : conn.database);
  const sch = catalog.schemas.find((s) => s.name === targetSchema);
  const tbl = sch?.tables.find((t) => t.name === table);
  if (!tbl) throw new CrudError(`Unknown table: ${targetSchema}.${table}`, 404);
  const overrides = getColumnOverrides(conn.id, targetSchema, table);
  return { conn, table: promoteColumns(tbl, overrides) };
}

// Cheap (already-cached catalog lookup, no live query) — the direct-vs-queued
// export decision uses this the same way listRows/mongoListRows already
// trust it for their own exact-count-vs-estimate branch.
export async function estimateRowCount(
  connection: string,
  schema: string | undefined,
  table: string,
): Promise<number> {
  const { table: t } = await resolveTable(connection, schema, table);
  return t.rowEstimate;
}

function assertColumn(table: TableInfo, column: string): void {
  if (!table.columns.some((c) => c.name === column)) {
    throw new CrudError(`Unknown column: ${column}`);
  }
}

export function displayColumnFor(conn: ConnectionConfig, table: TableInfo): string | null {
  const override = resolveTableOverride(listTableOverridesForConnection(conn.id), conn.id, table.schema, table.name);
  if (override?.displayColumn && table.columns.some((c) => c.name === override.displayColumn)) {
    return override.displayColumn;
  }
  return guessDisplayColumn(table);
}

// The table's real primary key, or — when introspection found none — the
// "pretend" primary key override (see TableOverride.primaryKey, set on the
// customize page for tables missing a real PK/unique constraint). Search
// treats either as a whole-value identifier: see matchTargetFor.
export function primaryKeyColumnsFor(conn: ConnectionConfig, table: TableInfo): string[] {
  if (table.primaryKey.length > 0) return table.primaryKey;
  const override = resolveTableOverride(listTableOverridesForConnection(conn.id), conn.id, table.schema, table.name);
  return override?.primaryKey ?? [];
}

// date/timestamp udtNames, normalized identically across engines (see
// dateColumns() in components/browse/view-types.ts, the client-side twin of
// this heuristic).
function isDateLikeUdt(udtName: string): boolean {
  return udtName === "date" || udtName.startsWith("timestamp");
}

// char/text-family udtNames across engines (varchar, char, text, mediumtext,
// bpchar, citext, ...) — a column already this shape needs no CAST(... AS
// CHAR)/::text to compare or return as a string. Casting it anyway turns a
// plain index on the column into an unindexable expression: that's what hit
// a MySQL statement-timeout on `SELECT DISTINCT CAST(name AS CHAR) ...
// ORDER BY 1 LIMIT 20` against a large indexed varchar column in production
// (see columnSuggestions).
function isTextLikeUdt(udtName: string): boolean {
  return /char|text/i.test(udtName);
}

// The ORDER BY to use when a request specifies no explicit sort: the
// customize-page "Grid settings" default sort column if one is set, else the
// table's last (highest-ordinal) *indexed* date/timestamp column, descending
// — an unsorted browse is far more often "show me the newest rows" than
// "show me primary-key order" — else null (caller falls back to PK order).
// The auto-pick requires an index: sorting by an unindexed column forces a
// full-table sort on every unsorted browse, which is exactly the silent
// slow-query risk this fallback shouldn't introduce on its own. (The
// admin-configured override above isn't gated on this — that's a deliberate
// per-table choice, not a blanket heuristic applied everywhere.)
function defaultSortFor(conn: ConnectionConfig, table: TableInfo): { column: string; dir: "asc" | "desc" } | null {
  const override = resolveTableOverride(listTableOverridesForConnection(conn.id), conn.id, table.schema, table.name);
  if (override?.defaultSort && table.columns.some((c) => c.name === override.defaultSort)) {
    return { column: override.defaultSort, dir: override.defaultSortDir ?? "asc" };
  }
  const dateCols = table.columns.filter((c) => isDateLikeUdt(c.udtName) && table.indexedColumns.includes(c.name));
  const lastDateCol = dateCols[dateCols.length - 1];
  return lastDateCol ? { column: lastDateCol.name, dir: "desc" } : null;
}

// The columns to actually SELECT for a grid-type fetch (listRows/
// listGroupedRows) — `hidden`/`hiddenInGrid` columns are dropped so a
// wide-content column (html/markdown/longtext — exactly what hiddenInGrid
// exists for) doesn't get read off disk and shipped over the wire on every
// browse just to be thrown away client-side. `getRow`/`exportRows` are
// deliberately NOT pruned this way: the row editor always needs every
// writable column (hidden or not — see the customize-page hidden-vs-
// hiddenInGrid design notes), and an export is a "give me everything" ask
// independent of grid display prefs.
//
// `requested` narrows it further to what the client is actually showing (its
// per-user column toggles), which is the difference between reading 3 columns
// and 30 on a wide table. Unknown names are ignored rather than trusted, and
// `alwaysInclude` is unioned back in either way.
function selectColumnsFor(
  conn: ConnectionConfig,
  table: TableInfo,
  alwaysInclude: (string | null)[],
  requested?: string[],
): ColumnInfo[] {
  const overrides = getColumnOverrides(conn.id, table.schema, table.name);
  const prunable = new Set(overrides.filter((o) => o.hidden || o.hiddenInGrid).map((o) => o.column));
  const keep = new Set(alwaysInclude.filter((c): c is string => !!c));
  const wanted = requested?.length ? new Set(requested) : null;

  return table.columns.filter(
    (c) => keep.has(c.name) || (!prunable.has(c.name) && (!wanted || wanted.has(c.name))),
  );
}

// ---------- list ----------

export async function listRows(params: ListParams, { signal }: QueryOptions): Promise<RowListResponse> {
  const { conn, table } = await resolveTable(params.connection, params.schema, params.table);
  if (conn.engine === "mongo") {
    const m = await import("@/app/api/database/mongo/data");
    return m.mongoListRows(conn, table, params, signal);
  }
  if (signal.aborted) throw new Error("Query cancelled");
  const dialect = getDialect(conn.engine);
  const timezone = await requestTimezone();
  const client = await getClient(conn, "read", timezone, { signal });

  try {
    const { tag: tagCols } = widgetOverrideColumns(conn.id, table.schema, table.name);
    const { clause: filterClause, values: filterValues } = buildFilterClause(
      table,
      params.filters ?? [],
      params.combinator ?? "and",
      dialect,
      0,
      tagCols,
    );
    const allValues: unknown[] = [...filterValues];

    const searchClause = params.search ? searchClauseFor(conn, table, params.search, allValues, dialect) : "";

    const clauses = [filterClause, searchClause].filter(Boolean);
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";

    let orderSql = "";
    const fallbackSort = params.sort ? null : defaultSortFor(conn, table);
    if (params.sort) {
      assertColumn(table, params.sort);
      // No explicit NULLS clause: a btree scanned backwards yields DESC/NULLS
      // FIRST, which is already Postgres' default for DESC. Asking for NULLS
      // LAST matches no scan direction, so the planner drops the index and
      // sorts the whole table — 171ms vs a 30s timeout on journey_sdk_logs.
      // ASC is unaffected either way; NULLS LAST is its default.
      orderSql = `ORDER BY ${renderColumnRef(dialect, findColumn(table, params.sort)!)} ${params.sortDir === "desc" ? "DESC" : "ASC"}`;
    } else if (fallbackSort) {
      orderSql = `ORDER BY ${dialect.quoteIdent(fallbackSort.column)} ${fallbackSort.dir === "desc" ? "DESC" : "ASC"}`;
    } else if (effectiveKey(table).length > 0) {
      orderSql = `ORDER BY ${effectiveKey(table)
        .map((c) => dialect.quoteIdent(c))
        .join(", ")}`;
    }

    const pageSize = Math.min(Math.max(params.pageSize, 1), 200);
    const offset = Math.max(params.page, 0) * pageSize;
    const fqtn = dialect.supportsSchemas
      ? `${dialect.quoteIdent(table.schema)}.${dialect.quoteIdent(table.name)}`
      : dialect.quoteIdent(table.name);

    const selectCols = selectColumnsFor(
      conn,
      table,
      [
        ...effectiveKey(table),
        displayColumnFor(conn, table),
        params.sort ?? null,
        fallbackSort?.column ?? null,
        ...labelInputColumns(conn, table),
      ],
      params.columns,
    );
    const selectSql = selectCols.map((c) => renderSelectItem(dialect, c)).join(", ");

    const sql = `SELECT ${selectSql} FROM ${fqtn} ${whereSql} ${orderSql} LIMIT ${pageSize + 1} OFFSET ${offset}`;
    const res = await client.query(sql, allValues, { signal });
    const hasMore = res.rows.length > pageSize;
    const rows = hasMore ? res.rows.slice(0, pageSize) : res.rows;
    normalizeTagColumns(rows, tagCols);

    // exact count only for tables known to be small — an unknown estimate is
    // never counted, since count(*) is a full scan and unknown skews large.
    let total: number | null = null;
    if (isSmallTable(table.rowEstimate, EXACT_COUNT_ROW_LIMIT)) {
      const countRes = await client.query(`SELECT count(*) AS n FROM ${fqtn} ${whereSql}`, allValues, { signal });
      total = Number(countRes.rows[0].n);
    } else if (!whereSql && isRowEstimateKnown(table.rowEstimate)) {
      total = table.rowEstimate;
    }

    const fkLabels = await fetchFkLabels(conn, table, rows, { signal });
    return { rows, hasMore, total, fkLabels };
  } finally {
    client.release();
  }
}

export interface GroupedListParams {
  connection: string;
  schema: string | undefined;
  table: string;
  groupBy: string;
  groupKind: "value" | "day"; // "day" truncates a date/timestamp column before grouping (calendar)
  perGroup: number; // max rows returned per distinct group
  maxGroups?: number; // max distinct groups fetched at all (default 50) — bounds total rows to maxGroups * perGroup
  sort?: string;
  sortDir?: "asc" | "desc";
  filters?: FilterCondition[];
  combinator?: Combinator;
  // Calendar's visible-month scope. Always AND'd in regardless of
  // `combinator` — it bounds *which* month is being browsed, not a filter
  // condition the user chose to OR against their others.
  dateRange?: { column: string; gte: string; lt: string };
  search?: string;
}

// The [start, next-day) bounds for a day-truncated group key, as plain
// timestamp strings. The calendar fetches each day with `col >= lower AND col <
// upper` against the *raw* date column (never a re-truncation of it), so the
// predicate stays sargable and rides the required index on that column. Day
// math is done on the date parts in UTC so the host timezone can't shift the
// boundary; date_trunc (Postgres) and DATE() (MySQL) both begin with YYYY-MM-DD.
function dayBounds(groupKey: unknown): { lower: string; upper: string } {
  const datePart = String(groupKey).slice(0, 10); // YYYY-MM-DD
  const [y, m, d] = datePart.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d) + 86_400_000);
  const nextPart = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-${String(
    next.getUTCDate(),
  ).padStart(2, "0")}`;
  return { lower: `${datePart} 00:00:00`, upper: `${nextPart} 00:00:00` };
}

// Phase 8.4 fix — Kanban/Calendar used to render whatever page the Table view
// had already fetched, bucketed client-side. With one global LIMIT, a group
// (kanban column / calendar day) bigger than the page size crowded every other
// group out of the response entirely. This runs a windowed query so every
// distinct group gets its own top-N, plus an exact per-group count so the UI
// can show "+N more" instead of silently dropping rows.
//
// A group-by column can still have unbounded cardinality (e.g. a high-cardinality
// FK) — total rows fetched is capped at maxGroups * perGroup by first picking
// which distinct groups to show, so a runaway group count can't blow up the
// query the way a runaway group *size* used to.
export async function listGroupedRows(params: GroupedListParams, { signal }: QueryOptions) {
  const { conn, table } = await resolveTable(params.connection, params.schema, params.table);
  if (conn.engine === "mongo") {
    const m = await import("@/app/api/database/mongo/data");
    return m.mongoListGroupedRows(conn, table, params, signal);
  }
  if (signal.aborted) throw new Error("Query cancelled");
  const dialect = getDialect(conn.engine);
  const timezone = await requestTimezone();
  const client = await getClient(conn, "read", timezone, { signal });

  try {
    assertColumn(table, params.groupBy);
    const { tag: tagCols } = widgetOverrideColumns(conn.id, table.schema, table.name);
    const { clause: filterClause, values: filterValues } = buildFilterClause(
      table,
      params.filters ?? [],
      params.combinator ?? "and",
      dialect,
      0,
      tagCols,
    );
    const allValues: unknown[] = [...filterValues];

    // Always AND'd — reusing buildFilterClause's own "and" combinator here,
    // independent of the user's `combinator` above, is what keeps this from
    // being OR'd away when the user's own filters are combined with "or".
    let dateRangeClause = "";
    if (params.dateRange) {
      const { clause, values } = buildFilterClause(
        table,
        [
          { column: params.dateRange.column, op: "gte", value: params.dateRange.gte },
          { column: params.dateRange.column, op: "lt", value: params.dateRange.lt },
        ],
        "and",
        dialect,
        allValues.length,
        tagCols,
      );
      dateRangeClause = clause;
      allValues.push(...values);
    }

    const searchClause = params.search ? searchClauseFor(conn, table, params.search, allValues, dialect) : "";

    const clauses = [filterClause, dateRangeClause, searchClause].filter(Boolean);
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";

    let orderSql = "";
    const fallbackSort = params.sort ? null : defaultSortFor(conn, table);
    if (params.sort) {
      assertColumn(table, params.sort);
      orderSql = `${renderColumnRef(dialect, findColumn(table, params.sort)!)} ${params.sortDir === "desc" ? "DESC" : "ASC"}`;
    } else if (fallbackSort) {
      orderSql = `${dialect.quoteIdent(fallbackSort.column)} ${fallbackSort.dir === "desc" ? "DESC" : "ASC"}`;
    } else if (effectiveKey(table).length > 0) {
      orderSql = effectiveKey(table)
        .map((c) => dialect.quoteIdent(c))
        .join(", ");
    } else {
      orderSql = renderColumnRef(dialect, findColumn(table, params.groupBy)!);
    }

    const groupByRef = renderColumnRef(dialect, findColumn(table, params.groupBy)!);
    const groupExpr = params.groupKind === "day" ? dialect.dateTrunc(groupByRef) : groupByRef;

    const fqtn = dialect.supportsSchemas
      ? `${dialect.quoteIdent(table.schema)}.${dialect.quoteIdent(table.name)}`
      : dialect.quoteIdent(table.name);

    const perGroup = Math.min(Math.max(params.perGroup, 1), 200);
    const maxGroups = Math.min(Math.max(params.maxGroups ?? 50, 1), 200);

    // ---- Calendar (day grouping) — index-friendly per-day fetch ----
    // Day grouping is only ever offered on an *indexed* date column (see
    // dateColumns in components/browse/view-types.ts). That lets the calendar
    // avoid the window-function path below — which reads and sorts the entire
    // visible month to keep a handful of rows per day. Instead:
    //   1) one grouped scan yields the day keys AND their exact counts, and
    //   2) each day's top-N is fetched via a sargable range predicate
    //      (col >= day AND col < day+1) in a single UNION ALL, so every day is
    //      a bounded index scan rather than a full-month sort.
    if (params.groupKind === "day") {
      const countSql = `SELECT ${groupExpr} AS __gk, count(*) AS n FROM ${fqtn} t ${whereSql} GROUP BY ${groupExpr} ORDER BY ${groupExpr} LIMIT ${maxGroups}`;
      const countRes = await client.query(countSql, allValues, { signal });
      const dayRows = (countRes.rows as { __gk: unknown; n: string | number }[]).filter((r) => r.__gk != null);
      const groupCounts: Record<string, number> = {};
      for (const r of dayRows) groupCounts[String(r.__gk)] = Number(r.n);
      if (dayRows.length === 0) return { rows: [], groupCounts: {}, fkLabels: {} };

      // Chips render only the display value, so fetch just pk + display + date.
      const selectCols = [
        ...new Set(
          [...effectiveKey(table), displayColumnFor(conn, table), params.groupBy].filter((c): c is string => !!c),
        ),
      ];
      const selectColsSql = selectCols.map((c) => `t.${dialect.quoteIdent(c)}`).join(", ");
      const dateCol = dialect.quoteIdent(params.groupBy);

      const fetchParams: unknown[] = [];
      const subqueries: string[] = [];
      for (const dr of dayRows) {
        // Rebuild filter/search per subquery so placeholders keep numbering
        // correctly across the UNION (Postgres $n is positional).
        const { clause: fc, values: fv } = buildFilterClause(
          table,
          params.filters ?? [],
          params.combinator ?? "and",
          dialect,
          fetchParams.length,
          tagCols,
        );
        fetchParams.push(...fv);
        const sc = params.search ? searchClauseFor(conn, table, params.search, fetchParams, dialect) : "";
        const { lower, upper } = dayBounds(dr.__gk);
        fetchParams.push(lower);
        const lo = dialect.placeholder(fetchParams.length);
        fetchParams.push(upper);
        const up = dialect.placeholder(fetchParams.length);
        const dayPred = `t.${dateCol} >= ${lo} AND t.${dateCol} < ${up}`;
        const where = `WHERE ${[fc, sc, dayPred].filter(Boolean).join(" AND ")}`;
        subqueries.push(`(SELECT ${selectColsSql} FROM ${fqtn} t ${where} ORDER BY ${orderSql} LIMIT ${perGroup})`);
      }
      const res = await client.query(subqueries.join(" UNION ALL "), fetchParams, { signal });
      const rows = res.rows as Record<string, unknown>[];
      normalizeTagColumns(rows, tagCols);
      // No FK-label resolution for calendar — chips render the display value only.
      return { rows, groupCounts, fkLabels: {} };
    }

    // Step 1 — which distinct groups to show, bounded to maxGroups.
    const distinctSql = `SELECT DISTINCT ${groupExpr} AS __gk FROM ${fqtn} t ${whereSql} ORDER BY ${groupExpr} LIMIT ${maxGroups}`;
    const distinctRes = await client.query(distinctSql, allValues, { signal });
    const groupKeys = (distinctRes.rows as { __gk: unknown }[]).map((r) => r.__gk);
    if (groupKeys.length === 0) {
      return { rows: [], groupCounts: {}, fkLabels: {} };
    }
    const nonNullKeys = groupKeys.filter((v) => v != null);
    const hasNullGroup = groupKeys.length > nonNullKeys.length;

    // Restrict both the ranked fetch and the count query to just those
    // groups — NULL can't be matched via `IN`, so it needs its own IS NULL arm.
    const inParts: string[] = [];
    if (nonNullKeys.length > 0) {
      const placeholders = nonNullKeys.map((_, i) => dialect.placeholder(allValues.length + i + 1)).join(", ");
      inParts.push(`${groupExpr} IN (${placeholders})`);
    }
    if (hasNullGroup) inParts.push(`${groupExpr} IS NULL`);
    const groupFilterClause = inParts.length > 1 ? `(${inParts.join(" OR ")})` : inParts[0];
    const scopedWhereSql = whereSql ? `${whereSql} AND ${groupFilterClause}` : `WHERE ${groupFilterClause}`;
    const scopedValues = [...allValues, ...nonNullKeys];

    // Kanban cards show a handful of fields via CardFields, so fetch the
    // table's non-hidden grid columns. (Day grouping returned above.)
    const selectCols = selectColumnsFor(conn, table, [
      ...effectiveKey(table),
      displayColumnFor(conn, table),
      params.sort ?? null,
      fallbackSort?.column ?? null,
      params.groupBy,
    ]);
    const selectColsSql = selectCols.map((c) => renderSelectItem(dialect, c, "t")).join(", ");

    const sql = `
      SELECT * FROM (
        SELECT ${selectColsSql}, ROW_NUMBER() OVER (PARTITION BY ${groupExpr} ORDER BY ${orderSql}) AS __group_rn
        FROM ${fqtn} t ${scopedWhereSql}
      ) __ranked WHERE __group_rn <= ${perGroup}`;
    const res = await client.query(sql, scopedValues, { signal });
    const rows = res.rows.map((r) => {
      const { __group_rn: _rn, ...rest } = r as Record<string, unknown>;
      return rest;
    });
    normalizeTagColumns(rows, tagCols);

    // exact row count per shown group, so the UI can flag truncated groups
    // ("+N more") instead of silently dropping rows past `perGroup`.
    const countSql = `SELECT ${groupExpr} AS __group_key, count(*) AS n FROM ${fqtn} t ${scopedWhereSql} GROUP BY ${groupExpr}`;
    const countRes = await client.query(countSql, scopedValues, { signal });
    const groupCounts: Record<string, number> = {};
    for (const row of countRes.rows as { __group_key: unknown; n: string | number }[]) {
      const key = row.__group_key == null ? "" : String(row.__group_key);
      groupCounts[key] = Number(row.n);
    }

    // Kanban cards resolve FK labels (day grouping returned above).
    const fkLabels = await fetchFkLabels(conn, table, rows, { signal });
    return { rows, groupCounts, fkLabels };
  } finally {
    client.release();
  }
}

export interface ExportSpec {
  connection: string;
  schema: string | undefined;
  table: string;
  format: "csv" | "json";
  rowLimit: number;
  // The client's requested column set (defaults to the grid's visible
  // columns) — narrowed further, and unioned with whatever's structurally
  // required, by selectColumnsFor, same as every other fetch in this file.
  columns: string[];
  // Subset of `columns` to also emit a "<col> (label)" companion for, via
  // the same fetchFkLabels machinery the grid resolves references with.
  labelColumns: string[];
  filters?: FilterCondition[];
  combinator?: Combinator;
  sort?: string;
  sortDir?: "asc" | "desc";
  search?: string;
}

// Streams a table export in bounded pages (EXPORT_CHUNK_SIZE rows at a time)
// straight to `sink` — a direct HTTP response or a job's temp file — so peak
// memory is one chunk, never the whole result set. Replaces the old
// exportRows, which loaded everything into an array first; millions of
// matching rows made that a real risk, and closing the tab on nothing
// listening for it left the query running to completion regardless.
export async function runExport(
  spec: ExportSpec,
  sink: NodeJS.WritableStream,
  { signal, onProgress }: QueryOptions & { onProgress?: (rowsWritten: number) => void },
): Promise<{ rowCount: number; truncated: boolean }> {
  const { conn, table } = await resolveTable(spec.connection, spec.schema, spec.table);
  if (conn.engine === "mongo") {
    const m = await import("@/app/api/database/mongo/data");
    return m.runMongoExport(conn, table, spec, sink, signal, onProgress);
  }
  if (signal.aborted) throw new Error("Query cancelled");
  const dialect = getDialect(conn.engine);
  const client = await getClient(conn, "read", await requestTimezone(), { signal });
  // A left/abandoned export is the worst case here: unlike a page of rows,
  // this can run to EXPORT_ROW_LIMIT unbounded — closing the tab or
  // clicking away should actually stop that scan, not just stop waiting on it.

  try {
    const { tag: tagCols } = widgetOverrideColumns(conn.id, table.schema, table.name);
    const { clause: filterClause, values: filterValues } = buildFilterClause(
      table,
      spec.filters ?? [],
      spec.combinator ?? "and",
      dialect,
      0,
      tagCols,
    );
    const allValues: unknown[] = [...filterValues];

    const searchClause = spec.search ? searchClauseFor(conn, table, spec.search, allValues, dialect) : "";

    const clauses = [filterClause, searchClause].filter(Boolean);
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";

    let orderSql = "";
    if (spec.sort) {
      assertColumn(table, spec.sort);
      orderSql = `ORDER BY ${renderColumnRef(dialect, findColumn(table, spec.sort)!)} ${spec.sortDir === "desc" ? "DESC" : "ASC"}`;
      if (dialect.engine === "postgres") {
        orderSql += " NULLS LAST";
      }
    } else if (effectiveKey(table).length > 0) {
      orderSql = `ORDER BY ${effectiveKey(table)
        .map((c) => dialect.quoteIdent(c))
        .join(", ")}`;
    }

    const fqtn = dialect.supportsSchemas
      ? `${dialect.quoteIdent(table.schema)}.${dialect.quoteIdent(table.name)}`
      : dialect.quoteIdent(table.name);

    // Same narrowing listRows applies for the grid — a requested column set,
    // unioned with the key/FK-label-input columns label resolution needs
    // regardless of what was checked, minus anything hidden/hiddenInGrid.
    const cols = selectColumnsFor(
      conn,
      table,
      [...effectiveKey(table), ...labelInputColumns(conn, table)],
      spec.columns.length > 0 ? spec.columns : undefined,
    );
    const selectSql = cols.map((c) => renderSelectItem(dialect, c)).join(", ");
    const outputColumns = cols
      .map((c) => c.name)
      .flatMap((c) => (spec.labelColumns.includes(c) ? [c, `${c} (label)`] : [c]));
    const rowLimit = Math.min(spec.rowLimit, EXPORT_ROW_LIMIT);
    const writer = createRowWriter(spec.format, sink, outputColumns);

    let rowCount = 0;
    let truncated = false;
    for (let offset = 0; ; offset += EXPORT_CHUNK_SIZE) {
      if (signal.aborted) throw new Error("Query cancelled");
      const remaining = rowLimit - rowCount;
      if (remaining <= 0) {
        truncated = true;
        break;
      }
      const pageSize = Math.min(EXPORT_CHUNK_SIZE, remaining);
      const res = await client.query(
        `SELECT ${selectSql} FROM ${fqtn} ${whereSql} ${orderSql} LIMIT ${pageSize + 1} OFFSET ${offset}`,
        allValues,
        { signal },
      );
      const hasMore = res.rows.length > pageSize;
      const pageRows = hasMore ? res.rows.slice(0, pageSize) : res.rows;
      if (pageRows.length === 0) break;

      let outputRows = pageRows;
      if (spec.labelColumns.length > 0) {
        const fkLabels = await fetchFkLabels(conn, table, pageRows, { signal });
        outputRows = pageRows.map((row) => {
          const withLabels: Record<string, unknown> = { ...row };
          for (const col of spec.labelColumns) {
            withLabels[`${col} (label)`] = fkLabelFor(fkLabels, col, row) ?? null;
          }
          return withLabels;
        });
      }
      writer.writeRows(outputRows);
      rowCount += pageRows.length;
      onProgress?.(rowCount);
      if (!hasMore) break;
    }
    writer.close();
    return { rowCount, truncated };
  } finally {
    client.release();
  }
}

// Phase 8.5 — M2M linked records. A junction table is just a regular table
// with two FK columns, so add/remove go through the existing generic
// createRow/deleteRow on that junction table; this is the one new piece:
// resolving "which other-side rows does this row link to" through the join,
// with a display label so the client doesn't need the other table's metadata.
export async function listLinkedRows(
  connection: string,
  junctionSchema: string | undefined,
  junctionTable: string,
  selfFkColumn: string,
  otherFkColumn: string,
  otherSchema: string | undefined,
  otherTableName: string,
  selfValue: unknown,
  { signal }: QueryOptions,
): Promise<{ rows: Record<string, unknown>[]; total: number }> {
  const { conn, table: junction } = await resolveTable(connection, junctionSchema, junctionTable);
  if (conn.engine === "mongo") {
    throw new CrudError("Linked-record (M2M) relationships are not supported for MongoDB connections", 501);
  }
  assertColumn(junction, selfFkColumn);
  assertColumn(junction, otherFkColumn);

  const catalog = await getConnectionCatalog(conn);
  const resolvedOtherSchema = otherSchema || (supportsSchemas(conn.engine) ? "public" : conn.database);
  const otherTable = catalog.schemas
    .find((s) => s.name === resolvedOtherSchema)
    ?.tables.find((t) => t.name === otherTableName);
  if (!otherTable) throw new CrudError("Unknown target table", 404);
  const otherPk = effectiveKey(otherTable)[0];
  if (!otherPk) throw new CrudError("Target table has no primary key or unique constraint", 400);
  const display = displayColumnFor(conn, otherTable) ?? otherPk;

  const dialect = getDialect(conn.engine);
  const client = await getClient(conn, "read", await requestTimezone(), { signal });
  try {
    const fqJunction = dialect.supportsSchemas
      ? `${dialect.quoteIdent(junction.schema)}.${dialect.quoteIdent(junctionTable)}`
      : dialect.quoteIdent(junctionTable);
    const fqOther = dialect.supportsSchemas
      ? `${dialect.quoteIdent(resolvedOtherSchema)}.${dialect.quoteIdent(otherTableName)}`
      : dialect.quoteIdent(otherTableName);

    // Only the projected values are cast to text (the client renders them as
    // labels). The join and the filter compare bare columns so both sides can
    // use their indexes — an FK and the PK it references already share a type.
    const selectDisplay = dialect.castToText(`o.${dialect.quoteIdent(display)}`);
    const selectOtherPk = dialect.castToText(`o.${dialect.quoteIdent(otherPk)}`);
    const joinOnOther = `o.${dialect.quoteIdent(otherPk)}`;
    const joinOnJunction = `j.${dialect.quoteIdent(otherFkColumn)}`;
    const whereSelf = `j.${dialect.quoteIdent(selfFkColumn)}`;

    const LIMIT = 50;

    const countSql = `SELECT COUNT(*) AS __count
                      FROM ${fqJunction} j
                      WHERE ${whereSelf} = ${dialect.placeholder(1)}`;
    const countRes = await client.query(countSql, [selfValue], { signal });
    const total = Number(countRes.rows[0]?.__count ?? 0);

    const sql = `SELECT j.*, ${selectDisplay} AS __label, ${selectOtherPk} AS __other_id
                 FROM ${fqJunction} j
                 JOIN ${fqOther} o
                   ON ${joinOnOther} = ${joinOnJunction}
                 WHERE ${whereSelf} = ${dialect.placeholder(1)}
                 LIMIT ${LIMIT}`;

    const res = await client.query(sql, [selfValue], { signal });
    return { rows: res.rows, total };
  } finally {
    client.release();
  }
}

// Equality against a bound parameter, without wrapping the column in a cast.
// `CAST(id AS CHAR) = ?` (MySQL) and `id::text = $1` (Postgres) are not
// sargable — the planner can't use the column's index and the lookup degrades
// to a full table scan, which is fatal on a large table. Bind the raw value
// instead and let the engine coerce the *parameter* to the column's type.
function equalsParam(columnExpr: string, placeholder: string): string {
  return `${columnExpr} = ${placeholder}`;
}

interface LabelJob {
  displayColumn: string; // source column that receives the labels
  targetConn: ConnectionConfig;
  schema: string; // concrete target schema (after $schema resolution)
  table: string;
  pairs: { from: string; to: string }[];
  constants: { toColumn: string; side?: "source" | "target"; value: string }[];
}

// For each single-column real FK and each matching virtual FK (composite,
// constant-filtered, possibly cross-connection / multi-tenant), resolve the
// target display label for the rows present.
//
// Labels are keyed by the reference column's value *plus* any source-side
// constant (discriminator) columns — see FkLabelSet. A polymorphic relation
// (`subject_id` + `subject_type`) reuses ids across parent tables, so keying by
// `subject_id` alone would hand a Course's title to a Batch row with the same id.
function labelJobsFor(conn: ConnectionConfig, table: TableInfo): LabelJob[] {
  const jobs: LabelJob[] = [];

  for (const fk of table.foreignKeys) {
    if (fk.columns.length !== 1) continue;
    jobs.push({
      displayColumn: fk.columns[0],
      targetConn: conn,
      schema: fk.referencedSchema,
      table: fk.referencedTable,
      pairs: [{ from: fk.columns[0], to: fk.referencedColumns[0] }],
      constants: [],
    });
  }
  // fromConnection/toConnection store connection ids, not names. Narrowed in
  // SQL rather than in memory: this runs on every listRows request, and
  // vfkMatchesSource only ever keeps rows whose fromConnection is this
  // connection — a strict subset of what the indexed query returns — so
  // reading (and JSON-parsing) the other connections' relationships first was
  // work whose result was always discarded.
  const vfks = listVirtualFksForConnection(conn.id).filter((v) =>
    vfkMatchesSource(v, conn.id, table.schema, table.name),
  );
  for (const v of vfks) {
    if (v.pairs.length === 0) continue;
    // getConnection accepts either an id or a name, so this needs no change
    // even though v.toConnection is now an id, not a name.
    const target = getConnection(v.toConnection);
    if (!target) continue;
    jobs.push({
      displayColumn: v.pairs[0].from,
      targetConn: target,
      schema: resolveToSchema(v, table.schema),
      table: v.toTable,
      pairs: v.pairs.map((p) => ({ from: p.from, to: p.to })),
      constants: v.constants,
    });
  }

  return jobs;
}

// The row columns label resolution reads. Derived from the same jobs the
// labeller runs, so a SELECT narrowed by the client can't drop a discriminator
// and silently mislabel a polymorphic reference.
function labelInputColumns(conn: ConnectionConfig, table: TableInfo): string[] {
  return labelJobsFor(conn, table).flatMap((job) => [
    ...job.pairs.map((p) => p.from),
    ...job.constants.filter((c) => c.side === "source").map((c) => c.toColumn),
  ]);
}

export async function fetchFkLabels(
  conn: ConnectionConfig,
  table: TableInfo,
  rows: Record<string, unknown>[],
  { signal }: QueryOptions,
): Promise<FkLabels> {
  const out: FkLabels = {};
  if (rows.length === 0) return out;

  // cookies() is already memoized per-request by Next.js, so resolving here
  // instead of threading a `timezone` param through every caller costs
  // nothing real and keeps this function's signature independent of it.
  const timezone = await requestTimezone();

  const jobs = labelJobsFor(conn, table);

  // Every job writing to the same reference column must agree on the key shape,
  // so the discriminator columns are unioned across jobs up front.
  const keyColumnsFor = new Map<string, string[]>();
  for (const job of jobs) {
    const discriminators = job.constants.filter((c) => c.side === "source").map((c) => c.toColumn);
    const prev = keyColumnsFor.get(job.displayColumn)?.slice(1) ?? [];
    const merged = [...new Set([...prev, ...discriminators])].sort();
    keyColumnsFor.set(job.displayColumn, [job.displayColumn, ...merged]);
  }

  const SEP = FK_KEY_SEP;

  await Promise.all(
    jobs.map(async (job) => {
      try {
        const keyColumns = keyColumnsFor.get(job.displayColumn)!;

        // Join keys for the target lookup, and the row keys each one labels.
        const seen = new Set<string>();
        const tuples: unknown[][] = [];
        const rowKeysByTuple = new Map<string, Set<string>>();
        for (const r of rows) {
          // A source-side constant restricts which rows this relation covers.
          const matchesSourceConstants = job.constants
            .filter((c) => c.side === "source")
            .every((c) => String(getPath(r, c.toColumn) ?? "") === c.value);
          if (!matchesSourceConstants) continue;

          // getPath, not r[p.from]: a virtual FK's source column can be a
          // the value lives at r.user.id, not a flat r["user.id"].
          const vals = job.pairs.map((p) => getPath(r, p.from));
          if (vals.some((v) => v === null || v === undefined)) continue;
          const tupleKey = vals.map((v) => String(v)).join(SEP);
          let rowKeys = rowKeysByTuple.get(tupleKey);
          if (!rowKeys) {
            rowKeys = new Set();
            rowKeysByTuple.set(tupleKey, rowKeys);
          }
          rowKeys.add(fkLabelKey(r, keyColumns));
          if (!seen.has(tupleKey)) {
            seen.add(tupleKey);
            tuples.push(vals);
          }
        }
        if (tuples.length === 0) return;

        const targetCatalog = await getConnectionCatalog(job.targetConn);
        const rawTargetTable = targetCatalog.schemas
          .find((s) => s.name === job.schema)
          ?.tables.find((t) => t.name === job.table);
        if (!rawTargetTable) return;
        const targetTable = promoteColumns(
          rawTargetTable,
          getColumnOverrides(job.targetConn.id, job.schema, job.table),
        );
        for (const p of job.pairs) if (!hasColumn(targetTable, p.to)) return;
        for (const c of job.constants) {
          if (c.side === "source") {
            if (!hasColumn(table, c.toColumn)) return;
          } else {
            if (!hasColumn(targetTable, c.toColumn)) return;
          }
        }

        const display = displayColumnFor(job.targetConn, targetTable);
        if (!display) return;
        // Nothing to resolve if the label would just echo the id.
        if (job.pairs.length === 1 && display === job.pairs[0].to) return;

        const keyCols = job.pairs.map((_, i) => `k${i}`);
        const targetConstants = job.constants.filter((c) => !c.side || c.side === "target");

        // Mongo has no SQL dialect/pooled client — look the target rows up
        // via the driver's find() instead of the SQL IN-list path below (see
        // app/api/database/mongo/fk-lookup.ts). Key/label values still funnel
        // through the same String(...)-join contract so a lookup resolves
        // identically regardless of which side (or neither) is Mongo.
        let keyToLabel: Map<string, string>;

        if (job.targetConn.engine === "mongo") {
          const { mongoFkLookup } = await import("@/app/api/database/mongo/fk-lookup");
          keyToLabel = await mongoFkLookup(
            job.targetConn,
            job.table,
            targetTable,
            job.pairs,
            tuples,
            targetConstants,
            display,
            SEP,
          );
        } else {
          const targetDialect = getDialect(job.targetConn.engine);
          const params: unknown[] = [];
          // Compare the raw column, never a cast of it — a cast is not
          // sargable and turns each label lookup into a full scan.
          const targetExpr = (col: string) => `t.${targetDialect.quoteIdent(col)}`;

          // The keys are an IN filter, not a joined table: every projected
          // value comes from `t` itself, so the keys only ever needed to
          // narrow it.
          //
          // Bind them bare. A parameter compared against a bare column is
          // *coercible* — the engine adopts the column's own type and
          // collation. Wrapping it in a cast (`CAST(? AS CHAR)`) instead
          // gives the value the connection's default collation with implicit
          // coercibility, and MySQL then refuses to compare it against an
          // implicitly-collated column of any other collation: "illegal mix
          // of collations". Which is every utf8mb4_unicode_ci column on a
          // MySQL 8 server, whose connection default is utf8mb4_0900_ai_ci.
          const rowExprs = tuples.map((tuple) => {
            const cols = tuple.map((val) => {
              params.push(val);
              return targetDialect.placeholder(params.length);
            });
            return cols.length === 1 ? cols[0] : `(${cols.join(", ")})`;
          });
          const keyExpr =
            job.pairs.length === 1
              ? targetExpr(job.pairs[0].to)
              : `(${job.pairs.map((p) => targetExpr(p.to)).join(", ")})`;
          const keyClause = `${keyExpr} IN (${rowExprs.join(", ")})`;

          const selectKeys = job.pairs.map((p, i) => `${targetExpr(p.to)} AS k${i}`);
          const constClause = targetConstants.map((c) => {
            params.push(c.value);
            return `${targetExpr(c.toColumn)} = ${targetDialect.placeholder(params.length)}`;
          });
          const where = `WHERE ${[keyClause, ...constClause].join(" AND ")}`;

          const client = await getClient(job.targetConn, "read", timezone, { signal });
          try {
            const fqTable = targetDialect.supportsSchemas
              ? `${targetDialect.quoteIdent(job.schema)}.${targetDialect.quoteIdent(job.table)}`
              : targetDialect.quoteIdent(job.table);

            const selectDisplay = targetDialect.castToText(`t.${targetDialect.quoteIdent(display)}`);

            const res = await client.query(
              `SELECT ${selectKeys.join(", ")}, ${selectDisplay} AS label
               FROM ${fqTable} t
               ${where}`,
              params,
              { signal },
            );

            keyToLabel = new Map<string, string>();
            for (const tr of res.rows) {
              keyToLabel.set(keyCols.map((kc) => String(tr[kc])).join(SEP), tr.label as string);
            }
          } finally {
            client.release();
          }
        }

        const labels: Record<string, string> = {};
        for (const [tupleKey, rowKeys] of rowKeysByTuple) {
          const label = keyToLabel.get(tupleKey);
          if (label == null) continue;
          for (const rowKey of rowKeys) labels[rowKey] = label;
        }
        if (Object.keys(labels).length === 0) return;

        // Merge: several relations may label the same column (one per
        // polymorphic type); they share keyColumns so the keys never collide.
        const existing = out[job.displayColumn];
        if (existing) Object.assign(existing.labels, labels);
        else out[job.displayColumn] = { keyColumns, labels };
      } catch {
        /* label resolution is best-effort */
      }
    }),
  );
  return out;
}

// ---------- single row ----------

function pkWhere(table: TableInfo, pk: Record<string, unknown>, values: unknown[], dialect: Dialect): string {
  // Falls back to the first unique constraint when there's no declared
  // primary key — Laravel-style pivot tables (user_id, post_id) commonly
  // have a unique composite index instead of a formal PK. And when a table
  // has NEITHER (some pivot tables only get plain, non-unique indexes on
  // each FK column), fall back further to whatever columns the caller
  // supplied in `pk` — still identifier-validated, just not DB-enforced as
  // unique. Matching every row that happens to share those values is the
  // correct behavior for e.g. an M2M "unlink", which already knows the FK
  // pair is the relationship's real identity regardless of a DB constraint.
  const key = effectiveKey(table);
  if (key.length > 0) {
    const parts = key.map((col) => {
      if (!(col in pk)) throw new CrudError(`Missing key part: ${col}`);
      values.push(pk[col]);
      return equalsParam(dialect.quoteIdent(col), dialect.placeholder(values.length));
    });
    return parts.join(" AND ");
  }
  const cols = Object.keys(pk);
  if (cols.length === 0) throw new CrudError("Table has no primary key or unique constraint; editing is not supported");
  const parts = cols.map((col) => {
    assertColumn(table, col);
    values.push(pk[col]);
    return equalsParam(dialect.quoteIdent(col), dialect.placeholder(values.length));
  });
  return parts.join(" AND ");
}

// Like pkWhere, but for read-only single-row lookups: accepts any validated
// column(s), not just the table's primary key. FK/virtual-FK targets can
// reference any unique column, not necessarily the primary key — requiring
// the full PK here would 404 valid reference lookups. Writes still go through
// the strict pkWhere below; RowEditor re-derives the real PK from the loaded
// row before editing/deleting, so this never weakens mutation safety.
function lookupWhere(table: TableInfo, key: Record<string, unknown>, values: unknown[], dialect: Dialect): string {
  const cols = Object.keys(key);
  if (cols.length === 0) throw new CrudError("No lookup key provided");
  const parts = cols.map((col) => {
    assertColumn(table, col);
    values.push(key[col]);
    return equalsParam(dialect.quoteIdent(col), dialect.placeholder(values.length));
  });
  return parts.join(" AND ");
}

export async function getRow(
  connection: string,
  schema: string | undefined,
  tableName: string,
  pk: Record<string, unknown>,
  { signal }: QueryOptions,
) {
  const { conn, table } = await resolveTable(connection, schema, tableName);
  if (conn.engine === "mongo") {
    const m = await import("@/app/api/database/mongo/data");
    return m.mongoGetRow(conn, table, pk, signal);
  }
  const dialect = getDialect(conn.engine);
  const values: unknown[] = [];
  const where = lookupWhere(table, pk, values, dialect);
  const timezone = await requestTimezone();
  const client = await getClient(conn, "read", timezone, { signal });
  try {
    const fqtn = dialect.supportsSchemas
      ? `${dialect.quoteIdent(table.schema)}.${dialect.quoteIdent(tableName)}`
      : dialect.quoteIdent(tableName);
    const res = await client.query(`SELECT * FROM ${fqtn} WHERE ${where}`, values, { signal });
    if (res.rows.length === 0) throw new CrudError("Row not found", 404);
    const row = res.rows[0];
    const { tag: tagCols } = widgetOverrideColumns(conn.id, table.schema, tableName);
    normalizeTagColumns([row], tagCols);
    const fkLabels = await fetchFkLabels(conn, table, [row], { signal });
    return { row, fkLabels };
  } finally {
    client.release();
  }
}

// Options for a reference picker: search the referenced table by its display column.
export async function referenceOptions(
  connection: string,
  schema: string | undefined,
  tableName: string,
  refColumn: string,
  search: string,
  { signal }: QueryOptions,
) {
  const { conn, table } = await resolveTable(connection, schema, tableName);
  // MongoDB has no declared relationships, so there is no reference target to
  // search here; the picker widget won't be offered for Mongo columns anyway.
  if (conn.engine === "mongo") return [] as { id: string; label: string }[];
  assertColumn(table, refColumn);
  const display = displayColumnFor(conn, table) ?? refColumn;
  const dialect = getDialect(conn.engine);
  const client = await getClient(conn, "read", await requestTimezone(), { signal });
  // Same reasoning as listRows: this runs per keystroke of a reference
  // search, and cancelling it client-side only stops the browser reading the
  // reply — destroying the connection is what stops the scan.
  try {
    const params: unknown[] = [];
    let where = "";
    if (search) {
      // caseInsensitiveLike already casts its expression to text/CHAR itself
      // (PG: `expr::text ILIKE`; MySQL: `LOWER(CAST(expr AS CHAR))`) — passing
      // an already-cast expression here would double it (`expr::text::text`).
      // Bind the term once per placeholder. MySQL's `?` is positional, so
      // reusing placeholder(1) for both predicates would leave the second one
      // unbound (Postgres's `$1` can repeat, MySQL's cannot).
      const matches: string[] = [];
      // The display column is only worth ILIKE-scanning when it's indexed —
      // same guard the "is" autocomplete uses (indexedColumns in
      // filter-builder.tsx) — otherwise this becomes an unindexed full-table
      // scan on every keystroke of a reference search. The ref/pk column is
      // always matched: it's the actual value being searched for and is
      // indexed by definition (primary key / unique).
      // Escaped like every other LIKE pattern in the app (see escapeLike): a
      // term containing `%`/`_` is a value the user typed, not a wildcard they
      // asked for, and a trailing backslash would otherwise start an escape
      // sequence the engine rejects as a malformed pattern.
      const pattern = `%${escapeLike(search, dialect.likeEscapeChar)}%`;
      if (display !== refColumn && table.indexedColumns.includes(display)) {
        params.push(pattern);
        matches.push(dialect.caseInsensitiveLike(dialect.quoteIdent(display), dialect.placeholder(params.length)));
      }
      params.push(pattern);
      matches.push(dialect.caseInsensitiveLike(dialect.quoteIdent(refColumn), dialect.placeholder(params.length)));
      where = `WHERE ${matches.join(" OR ")}`;
    }
    const fqtn = dialect.supportsSchemas
      ? `${dialect.quoteIdent(table.schema)}.${dialect.quoteIdent(tableName)}`
      : dialect.quoteIdent(tableName);

    const selectId = dialect.castToText(dialect.quoteIdent(refColumn));
    const selectLabel = dialect.castToText(dialect.quoteIdent(display));

    const res = await client.query(
      `SELECT ${selectId} AS id, ${selectLabel} AS label
       FROM ${fqtn} ${where}
       ORDER BY 2 LIMIT 50`,
      params,
      { signal },
    );
    return res.rows as { id: string; label: string }[];
  } finally {
    client.release();
  }
}

// Distinct existing values of a column, for the "autocomplete" widget —
// suggests values already used elsewhere in the table instead of a fixed
// enum. Unlike referenceOptions, the result isn't a constraint: the widget
// still accepts free text, these are just hints to reduce
// typos/near-duplicates (e.g. "New York" vs "new york").
export interface ColumnSuggestionsOptions extends QueryOptions {
  // "contains" (default) matches anywhere, case-insensitively — via
  // ILIKE/LOWER(CAST(...)) (see caseInsensitiveLike per dialect), which no
  // plain index can satisfy no matter the pattern shape. "prefix" is the
  // filter panel's indexed "is" autocomplete: a bare, case-sensitive
  // `LIKE 'search%'` against the raw column, sargable against a plain index
  // (assuming a byte/C-locale-comparable collation) — the whole point of
  // offering it is to avoid a full scan on a large indexed column.
  mode?: "contains" | "prefix";
  // 20 fits the autocomplete-as-you-type callers; the customize page's
  // "auto-fill options from data" button (which wants every distinct value
  // it can reasonably get, not just the first page) passes a much higher
  // cap explicitly. Clamped so a bad query param can't force an unbounded scan.
  limit?: number;
}

export async function columnSuggestions(
  connection: string,
  schema: string | undefined,
  tableName: string,
  column: string,
  search: string,
  opts: ColumnSuggestionsOptions,
) {
  const { mode = "contains", limit = 20, signal } = opts;
  const cappedLimit = Math.min(Math.max(1, Math.trunc(limit) || 20), 1000);
  const { conn, table } = await resolveTable(connection, schema, tableName);
  if (conn.engine === "mongo") {
    const m = await import("@/app/api/database/mongo/data");
    return m.mongoColumnSuggestions(conn, table, column, search, mode, cappedLimit);
  }
  assertColumn(table, column);
  const dialect = getDialect(conn.engine);
  const client = await getClient(conn, "read", await requestTimezone(), { signal });
  try {
    const params: unknown[] = [];
    const col = dialect.quoteIdent(column);
    const colInfo = table.columns.find((c) => c.name === column);
    const colExpr = colInfo && isTextLikeUdt(colInfo.udtName) ? col : dialect.castToText(col);
    let where = `WHERE ${col} IS NOT NULL`;
    if (search && mode === "prefix") {
      params.push(`${escapeLike(search, dialect.likeEscapeChar)}%`);
      where += ` AND ${colExpr} LIKE ${dialect.placeholder(params.length)}`;
    } else if (search) {
      // escaped for the same reason as the prefix branch above — `%`/`_` in the
      // term are literal characters the user typed, not wildcards.
      params.push(`%${escapeLike(search, dialect.likeEscapeChar)}%`);
      // caseInsensitiveLike casts to text/CHAR itself — pass the bare column,
      // not colExpr (already cast for the SELECT/prefix-LIKE uses below), or
      // a non-text column would get cast twice (`col::text::text ILIKE`).
      where += ` AND ${dialect.caseInsensitiveLike(col, dialect.placeholder(params.length))}`;
    }
    const fqtn = dialect.supportsSchemas
      ? `${dialect.quoteIdent(table.schema)}.${dialect.quoteIdent(tableName)}`
      : dialect.quoteIdent(tableName);

    const res = await client.query(
      `SELECT DISTINCT ${colExpr} AS value FROM ${fqtn} ${where} ORDER BY 1 LIMIT ${cappedLimit}`,
      params,
      { signal },
    );
    return (res.rows as { value: string }[]).map((r) => r.value);
  } finally {
    client.release();
  }
}

// ---------- writes ----------

// Why no write statement below is handed `{ signal }`, unlike every read in
// this file.
//
// Cancellation here is not a graceful "cancel this statement" — DbClient.query
// implements it by destroying the connection (pg's release(true), mysql2's
// connection.destroy()). Inside a transaction that has two consequences:
//   - The server rolls the open transaction back when the socket dies, so a
//     cancelled INSERT can't half-apply. That part is safe.
//   - But the rollback path is no longer reachable from *our* side: once the
//     socket is gone, client.rollback() can't reach the server, so we can't
//     make the outcome deterministic ourselves. An abort landing on COMMIT is
//     the bad case — committed and not-committed become indistinguishable to
//     us, on a request that has no reply channel left to report either.
// A read discarded mid-flight costs nothing; a write does, and an aborted
// fetch means "the browser tore the request down" (navigation, unmount,
// double-submit guard), not "the user retracted the write". Both writes are
// also already bounded — one row, or IMPORT_ROW_LIMIT rows in a single
// transaction — so an abandoned one is a finite cost that finishes, not the
// unbounded scan this cancellation work exists to stop.
//
// So the signal is honoured once, *before* BEGIN: a request already abandoned
// by then never opens a transaction at all. After that the write runs to
// completion.
function assertNotAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new CrudError("Request cancelled before the write started", 499);
}

function friendlyDbError(e: unknown, dialect: Dialect): CrudError {
  if (e instanceof CrudError) return e;
  const mapped = dialect.mapError(e);
  if (mapped) {
    return new CrudError(mapped.message, mapped.status);
  }
  return new CrudError(e instanceof Error ? e.message : String(e), 400);
}

function writableColumns(table: TableInfo, data: Record<string, unknown>): string[] {
  return Object.keys(data).filter((k) => {
    const col = table.columns.find((c) => c.name === k);
    return col && !col.isGenerated;
  });
}

function coerceValue(table: TableInfo, column: string, value: unknown, jsonOverrideColumns: Set<string>): unknown {
  if (value === "" || value === undefined) return null;
  const col = table.columns.find((c) => c.name === column);
  if (
    col &&
    (["json", "jsonb"].includes(col.udtName) || jsonOverrideColumns.has(column)) &&
    typeof value === "object" &&
    value !== null
  ) {
    return JSON.stringify(value);
  }
  return value;
}

// One fetch of column overrides, split by widget — avoids callers that need
// more than one widget's columns (e.g. listRows below wants "tag") hitting
// the metadata store separately for each.
//  - json: widget override forces "json" (e.g. a text column storing
//    serialized JSON) — needs the same stringify-before-write treatment as a
//    real json/jsonb column even though its introspected udtName is "text".
//  - tag: widget override is "tag" — the client always treats these as
//    string[], but the raw driver value is a real array only for a genuine
//    json/jsonb column; for plain text/varchar it's the JSON *text*
//    instead. Normalized to string[] on read (see normalizeTagColumns) so
//    every reader can just assume an array.
function widgetOverrideColumns(
  connectionId: string,
  schema: string,
  tableName: string,
): { json: Set<string>; tag: Set<string> } {
  const overrides = getColumnOverrides(connectionId, schema, tableName);
  const json = new Set<string>();
  const tag = new Set<string>();
  for (const o of overrides) {
    if (o.widget === "json") json.add(o.column);
    else if (o.widget === "tag") tag.add(o.column);
  }
  return { json, tag };
}

function normalizeTagValue(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((v) => String(v));
  if (typeof raw === "string" && raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map((v) => String(v));
    } catch {
      /* not JSON — fall through to empty */
    }
  }
  return [];
}

function normalizeTagColumns(rows: Record<string, unknown>[], cols: Set<string>): void {
  if (cols.size === 0) return;
  for (const row of rows) {
    for (const col of cols) {
      if (col in row) row[col] = normalizeTagValue(row[col]);
    }
  }
}

export async function createRow(
  connection: string,
  schema: string | undefined,
  tableName: string,
  data: Record<string, unknown>,
  { signal, actor }: QueryOptions & { actor?: string },
) {
  const { conn, table } = await resolveTable(connection, schema, tableName);
  if (conn.engine === "mongo") {
    const m = await import("@/app/api/database/mongo/data");
    return m.mongoCreateRow(conn, table, data, actor);
  }
  if (table.kind === "view") throw new CrudError("Views are read-only", 405);
  const dialect = getDialect(conn.engine);
  const cols = writableColumns(table, data);
  if (cols.length === 0) throw new CrudError("No writable columns in payload");
  const { json: jsonCols, tag: tagCols } = widgetOverrideColumns(conn.id, table.schema, tableName);
  // tag columns get the same stringify-if-object treatment as json ones —
  // a real json/jsonb column accepts the array natively; a plain text
  // column needs the JSON text, same as the "json" widget override case.
  const stringifyCols = new Set([...jsonCols, ...tagCols]);
  const values = cols.map((c) => coerceValue(table, c, data[c], stringifyCols));
  const placeholders = cols.map((_, i) => dialect.placeholder(i + 1));
  const fqtn = dialect.supportsSchemas
    ? `${dialect.quoteIdent(table.schema)}.${dialect.quoteIdent(tableName)}`
    : dialect.quoteIdent(tableName);

  const returningClause = dialect.supportsReturning ? " RETURNING *" : "";
  const sql = `INSERT INTO ${fqtn} (${cols.map((c) => dialect.quoteIdent(c)).join(", ")})
               VALUES (${placeholders.join(", ")})${returningClause}`;
  const client = await getClient(conn, "write", await requestTimezone(), { signal });
  try {
    assertNotAborted(signal);
    await client.beginTransaction();
    const res = await client.query(sql, values, { signal });
    await client.commit();
    logAudit({
      actor,
      action: "create",
      sql: `INSERT INTO ${table.schema}.${tableName}`,
      connections: [conn.id],
      rowCount: 1,
    });
    if (dialect.supportsReturning) {
      return res.rows[0];
    } else {
      const pkObj: Record<string, unknown> = {};
      const key = effectiveKey(table);
      if (key.length === 1) {
        const pkCol = key[0];
        pkObj[pkCol] = data[pkCol] ?? res.insertId;
      } else if (key.length > 1) {
        for (const pkCol of key) {
          pkObj[pkCol] = data[pkCol];
        }
      } else {
        // No PK or unique constraint (e.g. a Laravel-style pivot table with
        // only plain, non-unique indexes) — fall back to matching on every
        // column the caller actually inserted, which for a junction-table
        // link is exactly the FK pair, its real identity regardless of a
        // DB constraint.
        for (const col of Object.keys(data)) {
          pkObj[col] = data[col];
        }
      }
      // The row is already durable at this point (commit above succeeded) —
      // cancelling this read-back would report a failure for a write that
      // actually happened, so it deliberately ignores the caller's signal.
      const { row } = await getRow(connection, schema, tableName, pkObj, { signal: NEVER_ABORTED });
      return row;
    }
  } catch (e) {
    await client.rollback().catch(() => {});
    throw friendlyDbError(e, dialect);
  } finally {
    client.release();
  }
}

const IMPORT_ROW_LIMIT = 5000;

// Phase 8.7 — CSV import. Each row inserts in its own SAVEPOINT so one bad
// row (a failed constraint, a bad type) doesn't abort the whole batch —
// import what's valid, report exactly which rows and why weren't.
export async function bulkInsertRows(
  connection: string,
  schema: string | undefined,
  tableName: string,
  rows: Record<string, unknown>[],
  { signal, actor }: QueryOptions & { actor?: string },
): Promise<{ inserted: number; errors: { row: number; message: string }[] }> {
  if (rows.length === 0) return { inserted: 0, errors: [] };
  if (rows.length > IMPORT_ROW_LIMIT) {
    throw new CrudError(`Import is capped at ${IMPORT_ROW_LIMIT} rows per request`);
  }
  const { conn, table } = await resolveTable(connection, schema, tableName);
  if (conn.engine === "mongo") {
    const m = await import("@/app/api/database/mongo/data");
    return m.mongoBulkInsert(conn, table, rows, actor);
  }
  if (table.kind === "view") throw new CrudError("Views are read-only", 405);
  const dialect = getDialect(conn.engine);
  const fqtn = dialect.supportsSchemas
    ? `${dialect.quoteIdent(table.schema)}.${dialect.quoteIdent(tableName)}`
    : dialect.quoteIdent(tableName);

  const { json: jsonCols, tag: tagCols } = widgetOverrideColumns(conn.id, table.schema, tableName);
  // tag columns get the same stringify-if-object treatment as json ones —
  // a real json/jsonb column accepts the array natively; a plain text
  // column needs the JSON text, same as the "json" widget override case.
  const stringifyCols = new Set([...jsonCols, ...tagCols]);
  const client = await getClient(conn, "write", await requestTimezone(), { signal });
  let inserted = 0;
  const errors: { row: number; message: string }[] = [];
  try {
    assertNotAborted(signal);
    await client.beginTransaction();
    for (let i = 0; i < rows.length; i++) {
      const cols = writableColumns(table, rows[i]);
      if (cols.length === 0) {
        errors.push({ row: i, message: "No writable columns" });
        continue;
      }
      const values = cols.map((c) => coerceValue(table, c, rows[i][c], stringifyCols));
      const placeholders = cols.map((_, j) => dialect.placeholder(j + 1));
      await client.query("SAVEPOINT import_row", undefined, { signal });
      try {
        await client.query(
          `INSERT INTO ${fqtn} (${cols.map((c) => dialect.quoteIdent(c)).join(", ")}) VALUES (${placeholders.join(", ")})`,
          values,
          { signal },
        );
        await client.query("RELEASE SAVEPOINT import_row", undefined, { signal });
        inserted++;
      } catch (e) {
        await client.query("ROLLBACK TO SAVEPOINT import_row", undefined, { signal });
        errors.push({ row: i, message: friendlyDbError(e, dialect).message });
      }
    }
    await client.commit();
    logAudit({
      actor,
      action: "import",
      sql: `INSERT INTO ${table.schema}.${tableName} (bulk, ${inserted} rows)`,
      connections: [conn.id],
      rowCount: inserted,
    });
    return { inserted, errors };
  } catch (e) {
    await client.rollback().catch(() => {});
    throw friendlyDbError(e, dialect);
  } finally {
    client.release();
  }
}

export async function updateRow(
  connection: string,
  schema: string | undefined,
  tableName: string,
  pk: Record<string, unknown>,
  data: Record<string, unknown>,
  { expectedUpdatedAt, signal, actor }: QueryOptions & { expectedUpdatedAt?: string; actor?: string },
) {
  const { conn, table } = await resolveTable(connection, schema, tableName);
  if (conn.engine === "mongo") {
    const m = await import("@/app/api/database/mongo/data");
    // expectedUpdatedAt has to travel here too — dropping it silently turned
    // the concurrency check off for Mongo while the client still believed it
    // ran, so a concurrent edit overwrote the other one with no 409.
    return m.mongoUpdateRow(conn, table, pk, data, expectedUpdatedAt, actor);
  }
  if (table.kind === "view") throw new CrudError("Views are read-only", 405);
  const dialect = getDialect(conn.engine);
  const key = effectiveKey(table);
  const cols = writableColumns(table, data).filter((c) => !key.includes(c));
  if (cols.length === 0) throw new CrudError("No writable columns in payload");
  const { json: jsonCols, tag: tagCols } = widgetOverrideColumns(conn.id, table.schema, tableName);
  // tag columns get the same stringify-if-object treatment as json ones —
  // a real json/jsonb column accepts the array natively; a plain text
  // column needs the JSON text, same as the "json" widget override case.
  const stringifyCols = new Set([...jsonCols, ...tagCols]);
  const values: unknown[] = cols.map((c) => coerceValue(table, c, data[c], stringifyCols));
  const sets = cols.map((c, i) => `${dialect.quoteIdent(c)} = ${dialect.placeholder(i + 1)}`);
  let where = pkWhere(table, pk, values, dialect);
  // optimistic concurrency when the table has a recognisable timestamp column
  const updatedAtCol = findUpdatedAtColumn(table.columns);
  if (expectedUpdatedAt && updatedAtCol) {
    values.push(expectedUpdatedAt);
    if (dialect.engine === "postgres") {
      where += ` AND date_trunc('milliseconds', ${dialect.quoteIdent(updatedAtCol)}::timestamptz) = date_trunc('milliseconds', ${dialect.placeholder(values.length)}::timestamptz)`;
    } else if (dialect.engine === "mysql") {
      where += ` AND CAST(${dialect.quoteIdent(updatedAtCol)} AS DATETIME(3)) = CAST(${dialect.placeholder(values.length)} AS DATETIME(3))`;
    }
  }
  const fqtn = dialect.supportsSchemas
    ? `${dialect.quoteIdent(table.schema)}.${dialect.quoteIdent(tableName)}`
    : dialect.quoteIdent(tableName);

  const returningClause = dialect.supportsReturning ? " RETURNING *" : "";
  const sql = `UPDATE ${fqtn} SET ${sets.join(", ")} WHERE ${where}${returningClause}`;
  const client = await getClient(conn, "write", await requestTimezone(), { signal });
  try {
    await client.beginTransaction();
    const res = await client.query(sql, values, { signal });
    await client.commit();
    if (res.rowCount === 0) {
      throw new CrudError(
        expectedUpdatedAt
          ? "Row was modified by someone else since you loaded it (or no longer exists)"
          : "Row not found",
        409,
      );
    }
    logAudit({
      actor,
      action: "update",
      sql: `UPDATE ${table.schema}.${tableName}`,
      connections: [conn.id],
      rowCount: 1,
    });
    if (dialect.supportsReturning) {
      return res.rows[0];
    } else {
      // Same reasoning as createRow's read-back above: already durable, so
      // this ignores the caller's signal rather than risk cancelling it.
      const { row } = await getRow(connection, schema, tableName, pk, { signal: NEVER_ABORTED });
      return row;
    }
  } catch (e) {
    await client.rollback().catch(() => {});
    if (e instanceof CrudError) throw e;
    throw friendlyDbError(e, dialect);
  } finally {
    client.release();
  }
}

export async function deleteRow(
  connection: string,
  schema: string | undefined,
  tableName: string,
  pk: Record<string, unknown>,
  { signal, actor }: QueryOptions & { actor?: string },
) {
  const { conn, table } = await resolveTable(connection, schema, tableName);
  if (conn.engine === "mongo") {
    const m = await import("@/app/api/database/mongo/data");
    return m.mongoDeleteRow(conn, table, pk, actor);
  }
  if (table.kind === "view") throw new CrudError("Views are read-only", 405);
  const dialect = getDialect(conn.engine);
  const values: unknown[] = [];
  const where = pkWhere(table, pk, values, dialect);
  const fqtn = dialect.supportsSchemas
    ? `${dialect.quoteIdent(table.schema)}.${dialect.quoteIdent(tableName)}`
    : dialect.quoteIdent(tableName);

  const sql = `DELETE FROM ${fqtn} WHERE ${where}`;
  const client = await getClient(conn, "write", await requestTimezone(), { signal });
  try {
    await client.beginTransaction();
    const res = await client.query(sql, values, { signal });
    await client.commit();
    if (res.rowCount === 0) throw new CrudError("Row not found", 404);
    logAudit({
      actor,
      action: "delete",
      sql: `DELETE FROM ${table.schema}.${tableName}`,
      connections: [conn.id],
      rowCount: res.rowCount,
    });
    return { deleted: res.rowCount };
  } catch (e) {
    await client.rollback().catch(() => {});
    if (e instanceof CrudError) throw e;
    throw friendlyDbError(e, dialect);
  } finally {
    client.release();
  }
}

export async function distinctColumnValues(
  connection: string,
  schema: string | undefined,
  tableName: string,
  columnName: string,
  search: string,
  { signal }: QueryOptions,
) {
  const { conn, table } = await resolveTable(connection, schema, tableName);
  if (conn.engine === "mongo") {
    const m = await import("@/app/api/database/mongo/data");
    return m.mongoDistinctColumnValues(conn, table, columnName, search);
  }
  assertColumn(table, columnName);
  const dialect = getDialect(conn.engine);
  const client = await getClient(conn, "read", await requestTimezone(), { signal });
  try {
    const fqtn = dialect.supportsSchemas
      ? `${dialect.quoteIdent(table.schema)}.${dialect.quoteIdent(tableName)}`
      : dialect.quoteIdent(tableName);

    const res = await client.query(
      `SELECT ${dialect.quoteIdent(columnName)} AS value FROM ${fqtn}
       WHERE ${dialect.quoteIdent(columnName)} IS NOT NULL LIMIT 500`,
      [],
      { signal },
    );
    const seen = new Set<string>();
    for (const row of res.rows as { value: unknown }[]) {
      let arr: unknown;
      try {
        arr = typeof row.value === "string" ? JSON.parse(row.value) : row.value;
      } catch {
        continue;
      }
      if (!Array.isArray(arr)) continue;
      for (const item of arr) {
        if (typeof item === "string" && item) seen.add(item);
      }
    }
    const q = search.toLowerCase();
    return [...seen]
      .filter((v) => !q || v.toLowerCase().includes(q))
      .sort()
      .slice(0, 50);
  } finally {
    client.release();
  }
}
