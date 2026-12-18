import type { PagedRows } from "@/lib/types/route";
import type { RowCountResponse } from "@/lib/types/route";
import { type ConnectionConfig, type DbEngine, type FkLabels, type TableInfo, type RowListResponse } from "@/lib/types";
import { isSmallTable, isRowEstimateKnown } from "@/lib/row-estimate";
import { EXACT_COUNT_ROW_LIMIT } from "@/config/database";
import { vfkMatchesSource, resolveToSchema } from "@/lib/introspect/virtual-fk";
import { fkLabelKey, fkLabelFor, FK_KEY_SEP } from "@/lib/data/fk-labels";
import { createRowWriter } from "@/lib/exports/writers";
import { EXPORT_BATCH_SIZE, IMPORT_BATCH_SIZE, PAGE_MAX_SIZE } from "@/config";
import { ImportTally, batchImportRecords, type ImportRecord, type ImportResult, type ImportRow } from "@/lib/imports/result";
import { findUpdatedAtColumn, effectiveKey, promoteColumns, hasColumn } from "@/lib/introspect/heuristics";
import { getClient } from "../database";
import { NEVER_ABORTED } from "@/lib/timeout";
import { getDialect, getDriver } from "@/app/api/database/registry";
import type { Dialect } from "@/app/api/database/driver";
import { getConnection, getColumnOverrides, listTableOverridesForConnection, listVirtualFksForConnection } from "@/lib/metadata/store";
import { logAudit } from "@/lib/metadata/audit";
import { history, type HistoryListQuery } from "@/lib/metadata";
import { publishRowEvent } from "@/lib/live-broadcast";
import type { HistoryRow } from "@/lib/types";
import { resolveTableOverride } from "@/lib/introspect/overrides";
import { getConnectionCatalog } from "@/lib/introspect/catalog";
import { guessDisplayColumn } from "@/lib/introspect/heuristics";
import { buildFilterClause, escapeLike, type FilterCondition, type Combinator } from "@/lib/data/filters";
import { Table, Column } from "@/lib/data/table";
import { matchTargetFor, buildMatchClause } from "@/lib/data/search-match";
import { requestTimezone } from "@/lib/timezone";
import { nextDay } from "@/lib/date";
import { getPath } from "@/lib/utils";
import { CrudError } from "@/lib/errors";
import { parseCsvLine } from "@/lib/csv";
import { logger } from "@/lib/logger";

interface ValueRow {
  value: string;
}

interface UnknownValueRow {
  value: unknown;
}

export function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

export type Filter = FilterCondition;

export interface QueryOptions {
  signal: AbortSignal;
}

export interface WriteOptions extends QueryOptions {
  actor?: string;
}

export interface UpdateRowOptions extends WriteOptions {
  expectedUpdatedAt?: string;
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
  search?: string;
  columns?: string[];
  shape?: RowShape;
}

export type RowShape = "rows" | "documents";

async function searchClauseFor(
  conn: ConnectionConfig,
  table: TableInfo,
  term: string,
  values: unknown[],
  dialect: Dialect,
): Promise<string> {
  const target = matchTargetFor(table, term, await primaryKeyColumnsFor(conn, table));
  if (target.columns.length === 0) return "1 = 0";
  return buildMatchClause(target, term, values, dialect);
}

async function createTable(conn: ConnectionConfig, raw: TableInfo, schema: string, tableName: string): Promise<Table> {
  const overrides = await getColumnOverrides(conn.id, schema, tableName);
  return new Table(promoteColumns(raw, overrides), getDriver(conn.engine).dialect);
}

function stripHistoryDbPrefix(engine: DbEngine, schema: string): string {
  return engine === "postgres" ? schema.slice(schema.indexOf(".") + 1) : schema;
}

function historySchema(conn: ConnectionConfig, table: Table): string {
  return conn.engine === "postgres" ? `${conn.database}.${table.schema}` : table.schema;
}

export async function resolveTable(connectionName: string, schema: string | undefined, table: string) {
  const conn = await getConnection(connectionName);
  if (!conn) throw new CrudError(`Unknown connection: ${connectionName}`, 404);
  if (conn.disabled) throw new CrudError(`Connection "${connectionName}" is disabled`, 403);
  const catalog = await getConnectionCatalog(conn);
  if (catalog.error) throw new CrudError(`Connection error: ${catalog.error}`, 502);
  const requestedSchema = schema ? stripHistoryDbPrefix(conn.engine, schema) : schema;
  const targetSchema = requestedSchema || getDriver(conn.engine).defaultSchema(conn);
  const sch = catalog.schemas.find((s) => s.name === targetSchema);
  const tbl = sch?.tables.find((t) => t.name === table);
  if (!tbl) throw new CrudError(`Unknown table: ${targetSchema}.${table}`, 404);
  return { conn, table: await createTable(conn, tbl, targetSchema, table) };
}

function assertColumn(table: TableInfo, column: string): void {
  if (!table.columns.some((c) => c.name === column)) {
    throw new CrudError(`Unknown column: ${column}`);
  }
}

export async function displayColumnFor(conn: ConnectionConfig, table: TableInfo): Promise<string | null> {
  const override = resolveTableOverride(await listTableOverridesForConnection(conn.id), conn.id, table.schema, table.name);
  if (override?.displayColumn && table.columns.some((c) => c.name === override.displayColumn)) {
    return override.displayColumn;
  }
  return guessDisplayColumn(table);
}

export async function primaryKeyColumnsFor(conn: ConnectionConfig, table: TableInfo): Promise<string[]> {
  if (table.primaryKey.length > 0) return table.primaryKey;
  const override = resolveTableOverride(await listTableOverridesForConnection(conn.id), conn.id, table.schema, table.name);
  return override?.primaryKey ?? [];
}

function isDateLikeUdt(udtName: string): boolean {
  return udtName === "date" || udtName.startsWith("timestamp");
}

function isTextLikeUdt(udtName: string): boolean {
  return /char|text/i.test(udtName);
}

interface DefaultSort {
  column: string;
  dir: "asc" | "desc";
}

async function defaultSortFor(conn: ConnectionConfig, table: TableInfo): Promise<DefaultSort | null> {
  const override = resolveTableOverride(await listTableOverridesForConnection(conn.id), conn.id, table.schema, table.name);
  if (override?.defaultSort && table.columns.some((c) => c.name === override.defaultSort)) {
    return { column: override.defaultSort, dir: override.defaultSortDir ?? "asc" };
  }
  const dateCols = table.columns.filter((c) => isDateLikeUdt(c.udtName) && table.indexedColumns.includes(c.name));
  const lastDateCol = dateCols.at(-1);
  return lastDateCol ? { column: lastDateCol.name, dir: "desc" } : null;
}

async function selectColumnsFor(
  conn: ConnectionConfig,
  table: Table,
  alwaysInclude: (string | null)[],
  requested?: string[],
  shape: RowShape = "rows",
): Promise<Column[]> {
  const overrides = await getColumnOverrides(conn.id, table.schema, table.name);
  const prunable = new Set(overrides.filter((o) => o.hidden || (shape === "rows" && o.hiddenInGrid)).map((o) => o.column));
  const keep = new Set(alwaysInclude.filter((c): c is string => !!c));
  const wanted = requested?.length ? new Set(requested) : null;

  return table.columns.filter((c) => keep.has(c.name) || (!prunable.has(c.name) && (!wanted || wanted.has(c.name))));
}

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
    const { json: jsonCols, tag: tagCols } = await widgetOverrideColumns(conn.id, table.schema, table.name);
    const jsonDocCols = jsonDocumentColumns(table, jsonCols);
    const { clause: filterClause, values: filterValues } = buildFilterClause(
      table,
      params.filters ?? [],
      params.combinator ?? "and",
      dialect,
      0,
      tagCols,
    );
    const allValues: unknown[] = [...filterValues];

    const searchClause = params.search ? await searchClauseFor(conn, table, params.search, allValues, dialect) : "";

    const clauses = [filterClause, searchClause].filter(Boolean);
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";

    let orderSql = "";
    const fallbackSort = params.sort ? null : await defaultSortFor(conn, table);
    if (params.sort) {
      assertColumn(table, params.sort);
      orderSql = `ORDER BY ${table.column(params.sort).ref()} ${params.sortDir === "desc" ? "DESC" : "ASC"}`;
    } else if (fallbackSort) {
      orderSql = `ORDER BY ${table.column(fallbackSort.column).ref()} ${fallbackSort.dir === "desc" ? "DESC" : "ASC"}`;
    } else if (effectiveKey(table).length > 0) {
      orderSql = `ORDER BY ${effectiveKey(table)
        .map((c) => table.column(c).ref())
        .join(", ")}`;
    }

    const pageSize = Math.min(Math.max(params.pageSize, 1), PAGE_MAX_SIZE);
    const offset = Math.max(params.page, 0) * pageSize;
    const fqtn = dialect.tableRef(conn.name, table.schema, table.name);

    const selectCols = await selectColumnsFor(
      conn,
      table,
      [
        ...effectiveKey(table),
        await displayColumnFor(conn, table),
        params.sort ?? null,
        fallbackSort?.column ?? null,
        ...(await labelInputColumns(conn, table)),
      ],
      params.columns,
      params.shape,
    );
    const selectSql = selectCols.map((c) => c.toSelect()).join(", ");

    const sql = `SELECT ${selectSql} FROM ${fqtn} ${whereSql} ${orderSql} LIMIT ${pageSize + 1} OFFSET ${offset}`;
    const res = await client.query(sql, allValues, { signal });
    const hasMore = res.rows.length > pageSize;
    const rows = hasMore ? res.rows.slice(0, pageSize) : res.rows;
    normalizeTagColumns(rows, tagCols);
    normalizeJsonColumns(rows, jsonDocCols);

    let total: number | null = null;
    if (isSmallTable(table.rowEstimate, EXACT_COUNT_ROW_LIMIT)) {
      const countRes = await client.query(`SELECT count(*) AS n FROM ${fqtn} ${whereSql}`, allValues, { signal });
      total = Number(countRes.rows[0]?.n ?? 0);
    } else if (!whereSql && isRowEstimateKnown(table.rowEstimate)) {
      total = table.rowEstimate;
    }

    const fkLabels = await fetchFkLabels(conn, table, rows, { signal });
    return { rows, hasMore, total, fkLabels };
  } finally {
    client.release();
  }
}

export interface GroupedDateRange {
  column: string;
  gte: string;
  lt: string;
}

export interface GroupedListParams {
  connection: string;
  schema: string | undefined;
  table: string;
  groupBy: string;
  groupKind: "value" | "day";
  perGroup: number;
  maxGroups?: number;
  sort?: string;
  sortDir?: "asc" | "desc";
  filters?: FilterCondition[];
  combinator?: Combinator;
  dateRange?: GroupedDateRange;
  search?: string;
}

interface DayBounds {
  lower: string;
  upper: string;
}

function dayBounds(groupKey: unknown): DayBounds {
  const datePart = String(groupKey).slice(0, 10);
  return { lower: `${datePart} 00:00:00`, upper: `${nextDay(datePart)} 00:00:00` };
}

interface DayGroupCountRow {
  __gk: unknown;
  n: string | number;
}

interface GroupKeyRow {
  __gk: unknown;
}

interface ValueGroupCountRow {
  __group_key: unknown;
  n: string | number;
}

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
    const { json: jsonCols, tag: tagCols } = await widgetOverrideColumns(conn.id, table.schema, table.name);
    const jsonDocCols = jsonDocumentColumns(table, jsonCols);
    const { clause: filterClause, values: filterValues } = buildFilterClause(
      table,
      params.filters ?? [],
      params.combinator ?? "and",
      dialect,
      0,
      tagCols,
    );
    const allValues: unknown[] = [...filterValues];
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

    const searchClause = params.search ? await searchClauseFor(conn, table, params.search, allValues, dialect) : "";

    const clauses = [filterClause, dateRangeClause, searchClause].filter(Boolean);
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";

    let orderSql = "";
    const fallbackSort = params.sort ? null : await defaultSortFor(conn, table);
    if (params.sort) {
      assertColumn(table, params.sort);
      orderSql = `${table.column(params.sort)} ${params.sortDir === "desc" ? "DESC" : "ASC"}`;
    } else if (fallbackSort) {
      orderSql = `${table.column(fallbackSort.column)} ${fallbackSort.dir === "desc" ? "DESC" : "ASC"}`;
    } else if (effectiveKey(table).length > 0) {
      orderSql = effectiveKey(table)
        .map((c) => table.column(c))
        .join(", ");
    } else {
      orderSql = `${table.column(params.groupBy)}`;
    }

    const groupByRef = `${table.column(params.groupBy)}`;
    const groupExpr = params.groupKind === "day" ? table.column(params.groupBy).dateTrunc() : groupByRef;

    const fqtn = dialect.tableRef(conn.name, table.schema, table.name);

    const perGroup = Math.min(Math.max(params.perGroup, 1), PAGE_MAX_SIZE);
    const maxGroups = Math.min(Math.max(params.maxGroups ?? 50, 1), 200);
    if (params.groupKind === "day") {
      const countSql = `SELECT ${groupExpr} AS __gk, count(*) AS n FROM ${fqtn} t ${whereSql} GROUP BY ${groupExpr} ORDER BY ${groupExpr} LIMIT ${maxGroups}`;
      const countRes = await client.query(countSql, allValues, { signal });
      const dayRows = (countRes.rows as DayGroupCountRow[]).filter((r) => r.__gk != null);
      const groupCounts: Record<string, number> = {};
      for (const r of dayRows) groupCounts[String(r.__gk)] = Number(r.n);
      if (dayRows.length === 0) return { rows: [], groupCounts: {}, fkLabels: {} };

      const selectCols = [
        ...new Set([...effectiveKey(table), await displayColumnFor(conn, table), params.groupBy].filter((c): c is string => !!c)),
      ];
      const selectColsSql = selectCols.map((c) => table.column(c).toSelect("t")).join(", ");
      const dateCol = table.column(params.groupBy).ref("t");

      const fetchParams: unknown[] = [];
      const subqueries: string[] = [];
      for (const dr of dayRows) {
        const { clause: fc, values: fv } = buildFilterClause(
          table,
          params.filters ?? [],
          params.combinator ?? "and",
          dialect,
          fetchParams.length,
          tagCols,
        );
        fetchParams.push(...fv);
        const sc = params.search ? await searchClauseFor(conn, table, params.search, fetchParams, dialect) : "";
        const { lower, upper } = dayBounds(dr.__gk);
        fetchParams.push(lower);
        const lo = dialect.placeholder(fetchParams.length);
        fetchParams.push(upper);
        const up = dialect.placeholder(fetchParams.length);
        const dayPred = `${dateCol} >= ${lo} AND ${dateCol} < ${up}`;
        const where = `WHERE ${[fc, sc, dayPred].filter(Boolean).join(" AND ")}`;
        subqueries.push(`(SELECT ${selectColsSql} FROM ${fqtn} t ${where} ORDER BY ${orderSql} LIMIT ${perGroup})`);
      }
      const res = await client.query(subqueries.join(" UNION ALL "), fetchParams, { signal });
      const rows = res.rows as Record<string, unknown>[];
      normalizeTagColumns(rows, tagCols);
      normalizeJsonColumns(rows, jsonDocCols);
      return { rows, groupCounts, fkLabels: {} };
    }

    const distinctSql = `SELECT DISTINCT ${groupExpr} AS __gk FROM ${fqtn} t ${whereSql} ORDER BY ${groupExpr} LIMIT ${maxGroups}`;
    const distinctRes = await client.query(distinctSql, allValues, { signal });
    const groupKeys = (distinctRes.rows as GroupKeyRow[]).map((r) => r.__gk);
    if (groupKeys.length === 0) {
      return { rows: [], groupCounts: {}, fkLabels: {} };
    }
    const nonNullKeys = groupKeys.filter((v) => v != null);
    const hasNullGroup = groupKeys.length > nonNullKeys.length;

    const inParts: string[] = [];
    if (nonNullKeys.length > 0) {
      const placeholders = nonNullKeys.map((_, i) => dialect.placeholder(allValues.length + i + 1)).join(", ");
      inParts.push(`${groupExpr} IN (${placeholders})`);
    }
    if (hasNullGroup) inParts.push(`${groupExpr} IS NULL`);
    const groupFilterClause = inParts.length > 1 ? `(${inParts.join(" OR ")})` : inParts[0];
    const scopedWhereSql = whereSql ? `${whereSql} AND ${groupFilterClause}` : `WHERE ${groupFilterClause}`;
    const scopedValues = [...allValues, ...nonNullKeys];

    const selectCols = await selectColumnsFor(conn, table, [
      ...effectiveKey(table),
      await displayColumnFor(conn, table),
      params.sort ?? null,
      fallbackSort?.column ?? null,
      params.groupBy,
    ]);
    const selectColsSql = selectCols.map((c) => c.toSelect("t")).join(", ");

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
    normalizeJsonColumns(rows, jsonDocCols);

    const countSql = `SELECT ${groupExpr} AS __group_key, count(*) AS n FROM ${fqtn} t ${scopedWhereSql} GROUP BY ${groupExpr}`;
    const countRes = await client.query(countSql, scopedValues, { signal });
    const groupCounts: Record<string, number> = {};
    for (const row of countRes.rows as ValueGroupCountRow[]) {
      const key = row.__group_key == null ? "" : String(row.__group_key);
      groupCounts[key] = Number(row.n);
    }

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
  rowLimit?: number;
  columns: string[];
  labelColumns: string[];
  filters?: FilterCondition[];
  combinator?: Combinator;
  sort?: string;
  sortDir?: "asc" | "desc";
  search?: string;
}

export async function runExport(
  spec: ExportSpec,
  sink: NodeJS.WritableStream,
  { signal, onProgress }: QueryOptions & { onProgress?: (rowsWritten: number) => void },
): Promise<RowCountResponse> {
  const { conn, table } = await resolveTable(spec.connection, spec.schema, spec.table);
  if (conn.engine === "mongo") {
    const m = await import("@/app/api/database/mongo/data");
    return m.runMongoExport(conn, table, spec, sink, signal, onProgress);
  }
  if (signal.aborted) throw new Error("Query cancelled");
  const dialect = getDialect(conn.engine);
  const client = await getClient(conn, "read", await requestTimezone(), { signal });

  try {
    const { tag: tagCols } = await widgetOverrideColumns(conn.id, table.schema, table.name);
    const { clause: filterClause, values: filterValues } = buildFilterClause(
      table,
      spec.filters ?? [],
      spec.combinator ?? "and",
      dialect,
      0,
      tagCols,
    );
    const allValues: unknown[] = [...filterValues];

    const searchClause = spec.search ? await searchClauseFor(conn, table, spec.search, allValues, dialect) : "";

    const clauses = [filterClause, searchClause].filter(Boolean);
    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";

    const fqtn = dialect.tableRef(conn.name, table.schema, table.name);

    const cols = await selectColumnsFor(
      conn,
      table,
      [...effectiveKey(table), ...(await labelInputColumns(conn, table))],
      spec.columns.length > 0 ? spec.columns : undefined,
    );

    const orderParts: string[] = [];
    if (spec.sort) {
      assertColumn(table, spec.sort);
      orderParts.push(
        `${table.column(spec.sort)} ${spec.sortDir === "desc" ? "DESC" : "ASC"}${dialect.engine === "postgres" ? " NULLS LAST" : ""}`,
      );
    }
    const key = effectiveKey(table);
    if (key.length > 0) orderParts.push(...key.map((c) => table.column(c).ref()));
    else orderParts.push(...cols.map((c) => c.toText()));
    const orderSql = `ORDER BY ${orderParts.join(", ")}`;
    const selectSql = cols.map((c) => c.toSelect()).join(", ");
    const outputColumns = cols.map((c) => c.name).flatMap((c) => (spec.labelColumns.includes(c) ? [c, `${c} (label)`] : [c]));
    const rowLimit = spec.rowLimit ?? Infinity;
    const writer = createRowWriter(spec.format, sink, outputColumns, { signal });

    let rowCount = 0;
    for (let offset = 0; ; offset += EXPORT_BATCH_SIZE) {
      if (signal.aborted) throw new Error("Query cancelled");
      const remaining = rowLimit - rowCount;
      if (remaining <= 0) break;
      const pageSize = Math.min(EXPORT_BATCH_SIZE, remaining);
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
      await writer.rows(outputRows);
      rowCount += pageRows.length;
      onProgress?.(rowCount);
      if (!hasMore) break;
    }
    await writer.close();
    return { rowCount };
  } finally {
    client.release();
  }
}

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
): Promise<PagedRows<Record<string, unknown>>> {
  const { conn, table: junction } = await resolveTable(connection, junctionSchema, junctionTable);
  if (conn.engine === "mongo") {
    throw new CrudError("Linked-record (M2M) relationships are not supported for MongoDB connections", 501);
  }
  assertColumn(junction, selfFkColumn);
  assertColumn(junction, otherFkColumn);

  const catalog = await getConnectionCatalog(conn);
  const resolvedOtherSchema = otherSchema || getDriver(conn.engine).defaultSchema(conn);
  const rawOtherTable = catalog.schemas.find((s) => s.name === resolvedOtherSchema)?.tables.find((t) => t.name === otherTableName);
  if (!rawOtherTable) throw new CrudError("Unknown target table", 404);
  const otherTable = await createTable(conn, rawOtherTable, resolvedOtherSchema, otherTableName);
  const otherPk = effectiveKey(otherTable)[0];
  if (!otherPk) throw new CrudError("Target table has no primary key or unique constraint", 400);
  const display = (await displayColumnFor(conn, otherTable)) ?? otherPk;

  const dialect = getDialect(conn.engine);
  const client = await getClient(conn, "read", await requestTimezone(), { signal });
  try {
    const fqJunction = dialect.tableRef(conn.name, junction.schema, junctionTable);
    const fqOther = dialect.tableRef(conn.name, resolvedOtherSchema, otherTableName);

    const selectDisplay = otherTable.column(display).toText("o");
    const selectOtherPk = otherTable.column(otherPk).toText("o");
    const joinOnOther = otherTable.column(otherPk).ref("o");
    const joinOnJunction = junction.column(otherFkColumn).ref("j");
    const whereSelf = junction.column(selfFkColumn).ref("j");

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

function equalsParam(columnExpr: string, placeholder: string): string {
  return `${columnExpr} = ${placeholder}`;
}

interface FkColumnPair {
  from: string;
  to: string;
}

interface LabelConstant {
  toColumn: string;
  side?: "source" | "target";
  value: string;
}

interface LabelJob {
  displayColumn: string;
  targetConn: ConnectionConfig;
  schema: string;
  table: string;
  pairs: FkColumnPair[];
  constants: LabelConstant[];
}

async function labelJobsFor(conn: ConnectionConfig, table: TableInfo): Promise<LabelJob[]> {
  const jobs: LabelJob[] = [];

  for (const fk of table.foreignKeys) {
    const from = fk.columns[0];
    const to = fk.referencedColumns[0];
    if (fk.columns.length !== 1 || !from || !to) continue;
    jobs.push({
      displayColumn: from,
      targetConn: conn,
      schema: fk.referencedSchema,
      table: fk.referencedTable,
      pairs: [{ from, to }],
      constants: [],
    });
  }
  const vfks = (await listVirtualFksForConnection(conn.id)).filter((v) => vfkMatchesSource(v, conn.id, table.schema, table.name));
  for (const v of vfks) {
    if (v.pairs.length === 0) continue;
    const target = await getConnection(v.toConnection);
    if (!target) continue;
    jobs.push({
      displayColumn: v.pairs[0]?.from ?? "",
      targetConn: target,
      schema: resolveToSchema(v, table.schema),
      table: v.toTable,
      pairs: v.pairs.map((p) => ({ from: p.from, to: p.to })),
      constants: v.constants,
    });
  }

  return jobs;
}

async function labelInputColumns(conn: ConnectionConfig, table: TableInfo): Promise<string[]> {
  return (await labelJobsFor(conn, table)).flatMap((job) => [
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

  const timezone = await requestTimezone();

  const jobs = await labelJobsFor(conn, table);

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

        const seen = new Set<string>();
        const tuples: unknown[][] = [];
        const rowKeysByTuple = new Map<string, Set<string>>();
        for (const r of rows) {
          const matchesSourceConstants = job.constants
            .filter((c) => c.side === "source")
            .every((c) => String(getPath(r, c.toColumn) ?? "") === c.value);
          if (!matchesSourceConstants) continue;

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
        const rawTargetTable = targetCatalog.schemas.find((s) => s.name === job.schema)?.tables.find((t) => t.name === job.table);
        if (!rawTargetTable) return;
        const targetTable = promoteColumns(rawTargetTable, await getColumnOverrides(job.targetConn.id, job.schema, job.table));
        for (const p of job.pairs) if (!hasColumn(targetTable, p.to)) return;
        for (const c of job.constants) {
          if (c.side === "source") {
            if (!hasColumn(table, c.toColumn)) return;
          } else {
            if (!hasColumn(targetTable, c.toColumn)) return;
          }
        }

        const display = await displayColumnFor(job.targetConn, targetTable);
        if (!display) return;
        if (job.pairs.length === 1 && display === job.pairs[0]?.to) return;

        const keyCols = job.pairs.map((_, i) => `k${i}`);
        const targetConstants = job.constants.filter((c) => !c.side || c.side === "target");

        let keyToLabel: Map<string, string>;

        if (job.targetConn.engine === "mongo") {
          const { mongoFkLookup } = await import("@/app/api/database/mongo/fk-lookup");
          keyToLabel = await mongoFkLookup(job.targetConn, job.table, targetTable, job.pairs, tuples, targetConstants, display, SEP);
        } else {
          const targetDialect = getDialect(job.targetConn.engine);
          const targetTableSql = new Table(targetTable, targetDialect);
          const params: unknown[] = [];
          const targetExpr = (col: string) => targetTableSql.column(col).ref("t");
          const rowExprs = tuples.map((tuple) => {
            const cols = tuple.map((val) => {
              params.push(val);
              return targetDialect.placeholder(params.length);
            });
            return cols.length === 1 ? cols[0] : `(${cols.join(", ")})`;
          });
          const keyExpr =
            job.pairs.length === 1 ? targetExpr(job.pairs[0]?.to ?? "") : `(${job.pairs.map((p) => targetExpr(p.to)).join(", ")})`;
          const keyClause = `${keyExpr} IN (${rowExprs.join(", ")})`;

          const selectKeys = job.pairs.map((p, i) => `${targetExpr(p.to)} AS k${i}`);
          const constClause = targetConstants.map((c) => {
            params.push(c.value);
            return `${targetExpr(c.toColumn)} = ${targetDialect.placeholder(params.length)}`;
          });
          const where = `WHERE ${[keyClause, ...constClause].join(" AND ")}`;

          const client = await getClient(job.targetConn, "read", timezone, { signal });
          try {
            const fqTable = targetDialect.tableRef(job.targetConn.name, job.schema, job.table);

            const selectDisplay = targetTableSql.column(display).toText("t");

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
        const existing = out[job.displayColumn];
        if (existing) Object.assign(existing.labels, labels);
        else out[job.displayColumn] = { keyColumns, labels };
      } catch {}
    }),
  );
  return out;
}

function pkWhere(table: Table, pk: Record<string, unknown>, values: unknown[], dialect: Dialect): string {
  const key = effectiveKey(table);
  if (key.length > 0) {
    const parts = key.map((col) => {
      if (!(col in pk)) throw new CrudError(`Missing key part: ${col}`);
      values.push(pk[col]);
      return equalsParam(table.column(col).ref(), dialect.placeholder(values.length));
    });
    return parts.join(" AND ");
  }
  const cols = Object.keys(pk);
  if (cols.length === 0) throw new CrudError("Table has no primary key or unique constraint; editing is not supported");
  const parts = cols.map((col) => {
    values.push(pk[col]);
    return equalsParam(table.column(col).ref(), dialect.placeholder(values.length));
  });
  return parts.join(" AND ");
}

function lookupWhere(table: Table, key: Record<string, unknown>, values: unknown[], dialect: Dialect): string {
  const cols = Object.keys(key);
  if (cols.length === 0) throw new CrudError("No lookup key provided");
  const parts = cols.map((col) => {
    values.push(key[col]);
    return equalsParam(table.column(col).ref(), dialect.placeholder(values.length));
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
    const fqtn = dialect.tableRef(conn.name, table.schema, tableName);
    const selectSql = table.columns.map((c) => c.toSelect()).join(", ");
    const res = await client.query(`SELECT ${selectSql} FROM ${fqtn} WHERE ${where}`, values, { signal });
    if (res.rows.length === 0) throw new CrudError("Row not found", 404);
    const row = res.rows[0];
    if (!row) return { row: undefined, fkLabels: {} };
    const { json: jsonCols, tag: tagCols } = await widgetOverrideColumns(conn.id, table.schema, tableName);
    normalizeTagColumns([row], tagCols);
    normalizeJsonColumns([row], jsonDocumentColumns(table, jsonCols));
    const fkLabels = await fetchFkLabels(conn, table, [row], { signal });
    return { row, fkLabels };
  } finally {
    client.release();
  }
}

interface IdLabelOption {
  id: string;
  label: string;
}

export async function referenceOptions(
  connection: string,
  schema: string | undefined,
  tableName: string,
  refColumn: string,
  search: string,
  { signal }: QueryOptions,
) {
  const { conn, table } = await resolveTable(connection, schema, tableName);
  if (conn.engine === "mongo") return [] as IdLabelOption[];
  const refCol = table.column(refColumn);
  const display = (await displayColumnFor(conn, table)) ?? refColumn;
  const dialect = getDialect(conn.engine);
  const client = await getClient(conn, "read", await requestTimezone(), { signal });
  try {
    const params: unknown[] = [];
    let where = "";
    if (search) {
      const matches: string[] = [];
      const pattern = `%${escapeLike(search, dialect.likeEscapeChar)}%`;
      if (display !== refColumn && table.indexedColumns.includes(display)) {
        params.push(pattern);
        matches.push(table.column(display).caseInsensitiveLike(dialect.placeholder(params.length)));
      }
      params.push(pattern);
      matches.push(refCol.caseInsensitiveLike(dialect.placeholder(params.length)));
      where = `WHERE ${matches.join(" OR ")}`;
    }
    const fqtn = dialect.tableRef(conn.name, table.schema, tableName);

    const selectId = refCol.toText();
    const selectLabel = table.column(display).toText();

    const res = await client.query(
      `SELECT ${selectId} AS id, ${selectLabel} AS label
       FROM ${fqtn} ${where}
       ORDER BY 2 LIMIT 50`,
      params,
      { signal },
    );
    return res.rows as IdLabelOption[];
  } finally {
    client.release();
  }
}

export interface ColumnSuggestionsOptions extends QueryOptions {
  mode: "contains" | "prefix";
  limit: number | undefined;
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
  const dialect = getDialect(conn.engine);
  const client = await getClient(conn, "read", await requestTimezone(), { signal });
  try {
    const params: unknown[] = [];
    const colInfo = table.column(column);
    const col = colInfo.ref();
    const colExpr = isTextLikeUdt(colInfo.udtName) ? col : colInfo.toText();
    let where = `WHERE ${col} IS NOT NULL`;
    if (search && mode === "prefix") {
      params.push(`${escapeLike(search, dialect.likeEscapeChar)}%`);
      where += ` AND ${colExpr} LIKE ${dialect.placeholder(params.length)}`;
    } else if (search) {
      params.push(`%${escapeLike(search, dialect.likeEscapeChar)}%`);
      where += ` AND ${colInfo.caseInsensitiveLike(dialect.placeholder(params.length))}`;
    }
    const fqtn = dialect.tableRef(conn.name, table.schema, tableName);

    const res = await client.query(`SELECT DISTINCT ${colExpr} AS value FROM ${fqtn} ${where} ORDER BY 1 LIMIT ${cappedLimit}`, params, {
      signal,
    });
    return (res.rows as ValueRow[]).map((r) => r.value);
  } finally {
    client.release();
  }
}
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
  if (col && ["_json", "_jsonb"].includes(col.udtName) && Array.isArray(value)) {
    return value.map((element) => (element === null ? null : JSON.stringify(element)));
  }
  if (col && (["json", "jsonb"].includes(col.udtName) || jsonOverrideColumns.has(column)) && typeof value === "object" && value !== null) {
    return JSON.stringify(value);
  }
  return value;
}

interface WidgetOverrideColumns {
  json: Set<string>;
  tag: Set<string>;
}

async function widgetOverrideColumns(connectionId: string, schema: string, tableName: string): Promise<WidgetOverrideColumns> {
  const overrides = await getColumnOverrides(connectionId, schema, tableName);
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
    } catch {}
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

function jsonDocumentColumns(table: TableInfo, overrideCols: Set<string>): Set<string> {
  const cols = new Set(overrideCols);
  for (const col of table.columns) {
    if (col.udtName === "json" || col.udtName === "jsonb") cols.add(col.name);
  }
  return cols;
}

function normalizeJsonColumns(rows: Record<string, unknown>[], cols: Set<string>): void {
  if (cols.size === 0) return;
  for (const row of rows) {
    for (const col of cols) {
      const value = row[col];
      if (typeof value !== "string") continue;
      try {
        const parsed: unknown = JSON.parse(value);
        if (parsed !== null && typeof parsed === "object") row[col] = parsed;
      } catch {}
    }
  }
}

function pkFromRow(table: Table, row: Record<string, unknown>): Record<string, unknown> {
  const pk: Record<string, unknown> = {};
  for (const col of effectiveKey(table)) pk[col] = row[col];
  return pk;
}

export async function createRow(
  connection: string,
  schema: string | undefined,
  tableName: string,
  data: Record<string, unknown>,
  { signal, actor }: WriteOptions,
) {
  const { conn, table } = await resolveTable(connection, schema, tableName);
  if (conn.engine === "mongo") {
    const m = await import("@/app/api/database/mongo/data");
    const opts: WriteOptions = { signal };
    if (actor !== undefined) opts.actor = actor;
    return m.mongoCreateRow(conn, table, data, opts);
  }
  if (table.kind === "view") throw new CrudError("Views are read-only", 405);
  const dialect = getDialect(conn.engine);
  const cols = writableColumns(table, data);
  if (cols.length === 0) throw new CrudError("No writable columns in payload");
  const { json: jsonCols, tag: tagCols } = await widgetOverrideColumns(conn.id, table.schema, tableName);
  const stringifyCols = new Set([...jsonCols, ...tagCols]);
  const values = cols.map((c) => coerceValue(table, c, data[c], stringifyCols));
  const placeholders = cols.map((_, i) => dialect.placeholder(i + 1));
  const fqtn = dialect.tableRef(conn.name, table.schema, tableName);

  const returningClause = dialect.supportsReturning ? " RETURNING *" : "";
  const sql = `INSERT INTO ${fqtn} (${cols.map((c) => table.column(c)).join(", ")})
               VALUES (${placeholders.join(", ")})${returningClause}`;
  const client = await getClient(conn, "write", await requestTimezone(), { signal });
  try {
    assertNotAborted(signal);
    await client.beginTransaction();
    const res = await client.query(sql, values, { signal });
    await client.commit();
    logAudit({
      ...(actor !== undefined && { actor }),
      action: "create",
      sql: `INSERT INTO ${table.schema}.${tableName}`,
      connections: [conn.id],
      rowCount: 1,
    });
    let row: Record<string, unknown>;
    if (dialect.supportsReturning) {
      row = res.rows[0]!;
    } else {
      const pkObj: Record<string, unknown> = {};
      const key = effectiveKey(table);
      if (key.length === 1) {
        const pkCol = key[0];
        if (pkCol) pkObj[pkCol] = data[pkCol] ?? res.insertId;
      } else if (key.length > 1) {
        for (const pkCol of key) {
          pkObj[pkCol] = data[pkCol];
        }
      } else {
        for (const col of Object.keys(data)) {
          pkObj[col] = data[col];
        }
      }
      row = (await getRow(connection, schema, tableName, pkObj, { signal: NEVER_ABORTED })).row!;
    }
    await history.save({
      connectionId: conn.id,
      schema: historySchema(conn, table),
      table: tableName,
      pk: pkFromRow(table, row),
      action: "create",
      data: row,
      actor,
    });
    publishRowEvent(conn.id, table.schema, tableName, {
      type: "row",
      action: "create",
      pk: pkFromRow(table, row),
      ...(actor !== undefined && { actor }),
    });
    normalizeJsonColumns([row], jsonDocumentColumns(table, jsonCols));
    return row;
  } catch (e) {
    await client.rollback().catch(() => {});
    throw friendlyDbError(e, dialect);
  } finally {
    client.release();
  }
}

const MAX_BIND_PARAMS = 65_000;

function assertImportColumns(table: TableInfo, targetColumns: string[]): void {
  if (targetColumns.length === 0) throw new CrudError("Map at least one column to import");
  const invalid = targetColumns.filter((c) => !table.columns.some((col) => col.name === c && !col.isGenerated));
  if (invalid.length > 0) throw new CrudError(`Cannot import into: ${invalid.join(", ")}`);
}

export async function importRows(
  connection: string,
  schema: string | undefined,
  tableName: string,
  records: AsyncIterable<ImportRecord>,
  targetColumns: string[],
  { signal, actor }: WriteOptions,
): Promise<ImportResult> {
  const { conn, table } = await resolveTable(connection, schema, tableName);
  if (table.kind === "view") throw new CrudError("Views are read-only", 405);
  assertImportColumns(table, targetColumns);
  if (conn.engine === "mongo") {
    const m = await import("@/app/api/database/mongo/data");
    const opts: WriteOptions = { signal };
    if (actor !== undefined) opts.actor = actor;
    return m.mongoImportRows(conn, table, records, targetColumns, opts);
  }
  assertNotAborted(signal);
  const dialect = getDialect(conn.engine);
  const fqtn = dialect.tableRef(conn.name, table.schema, tableName);
  const columnSql = targetColumns.map((c) => table.column(c)).join(", ");
  const batchSize = Math.max(1, Math.min(IMPORT_BATCH_SIZE, Math.floor(MAX_BIND_PARAMS / targetColumns.length)));

  const { json: jsonCols, tag: tagCols } = await widgetOverrideColumns(conn.id, table.schema, tableName);
  const stringifyCols = new Set([...jsonCols, ...tagCols]);
  const client = await getClient(conn, "write", await requestTimezone(), { signal });
  const tally = new ImportTally();

  async function insert(rows: ImportRow[]): Promise<void> {
    const values: unknown[] = [];
    const tuples = rows.map(({ data }) => {
      const cells = targetColumns.map((c) => {
        if (!Object.hasOwn(data, c)) return "DEFAULT";
        const value = data[c];
        values.push(value === "" ? value : coerceValue(table, c, value, stringifyCols));
        return dialect.placeholder(values.length);
      });
      return `(${cells.join(", ")})`;
    });
    await client.query(`INSERT INTO ${fqtn} (${columnSql}) VALUES ${tuples.join(", ")}`, values, { signal });
  }

  async function insertRowByRow(batch: ImportRow[]): Promise<void> {
    let inserted = 0;
    await client.beginTransaction();
    try {
      for (const row of batch) {
        if (tally.overLimit) break;
        await client.query("SAVEPOINT import_row", undefined, { signal });
        try {
          await insert([row]);
          await client.query("RELEASE SAVEPOINT import_row", undefined, { signal });
          inserted++;
        } catch (e) {
          if (signal.aborted) throw e;
          await client.query("ROLLBACK TO SAVEPOINT import_row", undefined, { signal });
          tally.addError(row.index, friendlyDbError(e, dialect).message);
        }
      }
      await client.commit();
      tally.inserted += inserted;
    } catch (e) {
      await client.rollback().catch(() => {});
      throw e;
    }
  }

  async function flush(batch: ImportRow[]): Promise<void> {
    await client.beginTransaction();
    try {
      await insert(batch);
      await client.commit();
      tally.inserted += batch.length;
      return;
    } catch (e) {
      await client.rollback().catch(() => {});
      if (signal.aborted) throw e;
    }
    await insertRowByRow(batch);
  }

  try {
    await batchImportRecords(records, targetColumns, batchSize, tally, flush, { signal });
    return tally.result();
  } catch (e) {
    throw friendlyDbError(e, dialect);
  } finally {
    client.release();
    if (tally.inserted > 0) {
      logAudit({
        ...(actor !== undefined && { actor }),
        action: "import",
        sql: `INSERT INTO ${table.schema}.${tableName} (bulk, ${tally.inserted} rows)`,
        connections: [conn.id],
        rowCount: tally.inserted,
      });
      publishRowEvent(conn.id, table.schema, tableName, { type: "row", action: "bulk", pk: null });
    }
  }
}

export async function updateRow(
  connection: string,
  schema: string | undefined,
  tableName: string,
  pk: Record<string, unknown>,
  data: Record<string, unknown>,
  { expectedUpdatedAt, signal, actor }: UpdateRowOptions,
) {
  const { conn, table } = await resolveTable(connection, schema, tableName);
  if (conn.engine === "mongo") {
    const m = await import("@/app/api/database/mongo/data");
    const opts: WriteOptions = { signal };
    if (actor !== undefined) opts.actor = actor;
    return m.mongoUpdateRow(conn, table, pk, data, expectedUpdatedAt, opts);
  }
  if (table.kind === "view") throw new CrudError("Views are read-only", 405);
  const dialect = getDialect(conn.engine);
  const key = effectiveKey(table);
  const cols = writableColumns(table, data).filter((c) => !key.includes(c));
  if (cols.length === 0) throw new CrudError("No writable columns in payload");
  const { json: jsonCols, tag: tagCols } = await widgetOverrideColumns(conn.id, table.schema, tableName);
  const stringifyCols = new Set([...jsonCols, ...tagCols]);
  const values: unknown[] = cols.map((c) => coerceValue(table, c, data[c], stringifyCols));
  const sets = cols.map((c, i) => `${table.column(c)} = ${dialect.placeholder(i + 1)}`);
  let where = pkWhere(table, pk, values, dialect);
  const updatedAtCol = findUpdatedAtColumn(table.columns);
  if (expectedUpdatedAt && updatedAtCol) {
    values.push(expectedUpdatedAt);
    const updatedAtRef = table.column(updatedAtCol).ref();
    if (dialect.engine === "postgres") {
      where += ` AND date_trunc('milliseconds', ${updatedAtRef}::timestamptz) = date_trunc('milliseconds', ${dialect.placeholder(values.length)}::timestamptz)`;
    } else if (dialect.engine === "mysql") {
      where += ` AND CAST(${updatedAtRef} AS DATETIME(3)) = CAST(${dialect.placeholder(values.length)} AS DATETIME(3))`;
    }
  } else if (expectedUpdatedAt && !updatedAtCol) {
    logger.warn(
      { connection, schema: table.schema, table: tableName },
      "optimistic concurrency check requested but skipped — no updated_at-like column found",
    );
  }
  const fqtn = dialect.tableRef(conn.name, table.schema, tableName);

  const returningClause = dialect.supportsReturning ? " RETURNING *" : "";
  const sql = `UPDATE ${fqtn} SET ${sets.join(", ")} WHERE ${where}${returningClause}`;
  const client = await getClient(conn, "write", await requestTimezone(), { signal });
  try {
    await client.beginTransaction();
    const beforeRow = await history.before(async () => {
      const beforeValues: unknown[] = [];
      const beforeWhere = pkWhere(table, pk, beforeValues, dialect);
      const beforeSql = `SELECT ${table.columns.map((c) => c.toSelect()).join(", ")} FROM ${fqtn} WHERE ${beforeWhere}`;
      const beforeRes = await client.query(beforeSql, beforeValues, { signal });
      return beforeRes.rows[0] ?? null;
    }, signal);
    const res = await client.query(sql, values, { signal });
    if (res.rowCount === 0) {
      await client.rollback().catch(() => {});
      throw new CrudError(
        expectedUpdatedAt ? "Row was modified by someone else since you loaded it (or no longer exists)" : "Row not found",
        409,
      );
    }
    let row: Record<string, unknown>;
    if (dialect.supportsReturning) {
      row = res.rows[0]!;
      await client.commit();
    } else {
      const selectValues: unknown[] = [];
      const selectWhere = pkWhere(table, pk, selectValues, dialect);
      const selectSql = `SELECT ${table.columns.map((c) => c.toSelect()).join(", ")} FROM ${fqtn} WHERE ${selectWhere}`;
      const selectRes = await client.query(selectSql, selectValues, { signal: NEVER_ABORTED });
      await client.commit();
      row = selectRes.rows[0]!;
    }
    logAudit({
      ...(actor !== undefined && { actor }),
      action: "update",
      sql: `UPDATE ${table.schema}.${tableName}`,
      connections: [conn.id],
      rowCount: 1,
    });
    await history.save({
      connectionId: conn.id,
      schema: historySchema(conn, table),
      table: tableName,
      pk,
      action: "update",
      data: beforeRow,
      actor,
    });
    publishRowEvent(conn.id, table.schema, tableName, {
      type: "row",
      action: "update",
      pk,
      ...(actor !== undefined && { actor }),
    });
    normalizeJsonColumns([row], jsonDocumentColumns(table, jsonCols));
    return row;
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
  { signal, actor }: WriteOptions,
) {
  const { conn, table } = await resolveTable(connection, schema, tableName);
  if (conn.engine === "mongo") {
    const m = await import("@/app/api/database/mongo/data");
    const opts: WriteOptions = { signal };
    if (actor !== undefined) opts.actor = actor;
    return m.mongoDeleteRow(conn, table, pk, opts);
  }
  if (table.kind === "view") throw new CrudError("Views are read-only", 405);
  const dialect = getDialect(conn.engine);
  const values: unknown[] = [];
  const where = pkWhere(table, pk, values, dialect);
  const fqtn = dialect.tableRef(conn.name, table.schema, tableName);

  const sql = `DELETE FROM ${fqtn} WHERE ${where}`;
  const client = await getClient(conn, "write", await requestTimezone(), { signal });
  try {
    await client.beginTransaction();
    const beforeRow = await history.before(async () => {
      const beforeValues: unknown[] = [];
      const beforeWhere = pkWhere(table, pk, beforeValues, dialect);
      const beforeSql = `SELECT ${table.columns.map((c) => c.toSelect()).join(", ")} FROM ${fqtn} WHERE ${beforeWhere}`;
      const beforeRes = await client.query(beforeSql, beforeValues, { signal });
      return beforeRes.rows[0] ?? null;
    }, signal);
    const res = await client.query(sql, values, { signal });
    await client.commit();
    if (res.rowCount === 0) throw new CrudError("Row not found", 404);
    logAudit({
      ...(actor !== undefined && { actor }),
      action: "delete",
      sql: `DELETE FROM ${table.schema}.${tableName}`,
      connections: [conn.id],
      rowCount: res.rowCount,
    });
    await history.save({
      connectionId: conn.id,
      schema: historySchema(conn, table),
      table: tableName,
      pk,
      action: "delete",
      data: beforeRow,
      actor,
    });
    publishRowEvent(conn.id, table.schema, tableName, {
      type: "row",
      action: "delete",
      pk,
      ...(actor !== undefined && { actor }),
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

async function rowExists(
  connection: string,
  schema: string | undefined,
  tableName: string,
  pk: Record<string, unknown>,
  signal: AbortSignal,
): Promise<boolean> {
  try {
    await getRow(connection, schema, tableName, pk, { signal });
    return true;
  } catch (e) {
    if (e instanceof CrudError && e.status === 404) return false;
    throw e;
  }
}

export async function restoreRowRevision(revisionId: string, { signal, actor }: WriteOptions): Promise<Record<string, unknown>> {
  const entry = await history.entry(revisionId, signal);
  if (!entry || !entry.data) throw new CrudError("Nothing to restore", 404);
  const opts: WriteOptions = { signal };
  if (actor !== undefined) opts.actor = actor;
  const exists = await rowExists(entry.connectionId, entry.schema, entry.table, entry.pk, signal);
  return exists
    ? updateRow(entry.connectionId, entry.schema, entry.table, entry.pk, entry.data, opts)
    : createRow(entry.connectionId, entry.schema, entry.table, entry.data, opts);
}

export async function listHistoryForTable(
  connection: string,
  schema: string | undefined,
  tableName: string,
  limit: number | undefined,
  { signal }: QueryOptions,
): Promise<HistoryRow[]> {
  const { conn, table } = await resolveTable(connection, schema, tableName);
  const query: HistoryListQuery = { connectionId: conn.id, schema: historySchema(conn, table), table: tableName };
  if (limit !== undefined) query.limit = limit;
  return history.list(query, signal);
}

export async function listHistoryForRow(
  connection: string,
  schema: string | undefined,
  tableName: string,
  pk: Record<string, unknown>,
  { signal }: QueryOptions,
): Promise<HistoryRow[]> {
  const { conn, table } = await resolveTable(connection, schema, tableName);
  return history.revisions({ connectionId: conn.id, schema: historySchema(conn, table), table: tableName, pk }, signal);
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
  const dialect = getDialect(conn.engine);
  const client = await getClient(conn, "read", await requestTimezone(), { signal });
  try {
    const fqtn = dialect.tableRef(conn.name, table.schema, tableName);
    const col = table.column(columnName).ref();

    const res = await client.query(`SELECT ${col} AS value FROM ${fqtn} WHERE ${col} IS NOT NULL LIMIT 500`, [], {
      signal,
    });
    const seen = new Set<string>();
    for (const row of res.rows as UnknownValueRow[]) {
      let arr: unknown = row.value;
      if (typeof row.value === "string") {
        try {
          arr = JSON.parse(row.value);
        } catch {
          arr = parseCsvLine(row.value);
        }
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
