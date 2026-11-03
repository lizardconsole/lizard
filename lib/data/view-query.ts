import type { QueryResult, QueryResultColumn, QueryShape } from "@/lib/types";
import type { Dialect } from "@/app/api/database/driver";
import { isComplete, escapeLike, type FilterCondition, type FilterSet } from "@/lib/data/filters";
import { dayStart, isDateOnly, nextDay } from "@/lib/date";

export type SortDir = "asc" | "desc";

export interface ViewSort {
  column: string;
  dir: SortDir;
}

export interface ViewQueryState {
  filters: FilterSet;
  search: string;
  sort: ViewSort | null;
}

export interface ShapedQuery {
  shape: QueryShape;
  params: unknown[];
}

export const EMPTY_VIEW_STATE: ViewQueryState = { filters: { combinator: "and", conditions: [] }, search: "", sort: null };

export function isEmptyViewState(state: ViewQueryState): boolean {
  return state.filters.conditions.length === 0 && !state.search.trim() && !state.sort;
}

const TIMESTAMP_TYPES = /^(date|datetime|timestamp|timestamptz|timestamp with time zone)$/i;

function isTimestampType(type: string | undefined): boolean {
  return !!type && TIMESTAMP_TYPES.test(type);
}

function uniqueColumns(columns: QueryResultColumn[]): QueryResultColumn[] {
  const counts = new Map<string, number>();
  for (const c of columns) counts.set(c.name, (counts.get(c.name) ?? 0) + 1);
  return columns.filter((c) => counts.get(c.name) === 1);
}

export function buildViewShape(state: ViewQueryState, allColumns: QueryResultColumn[], dialect: Dialect): ShapedQuery {
  const params: unknown[] = [];
  const columns = uniqueColumns(allColumns);
  const typeOf = new Map(columns.map((c) => [c.name, c.type]));
  const push = (value: unknown) => {
    params.push(value);
    return dialect.placeholder(params.length);
  };
  const like = (col: string, pattern: string) => dialect.caseInsensitiveLike(col, push(pattern));
  const esc = (value: unknown) => escapeLike(String(value), dialect.likeEscapeChar);

  function condition(f: FilterCondition): string | null {
    if (!typeOf.has(f.column) || !isComplete(f)) return null;
    const col = dialect.quoteIdent(f.column);
    const timestamp = isTimestampType(typeOf.get(f.column));
    const dateOnly = timestamp && isDateOnly(f.value);
    switch (f.op) {
      case "null":
        return `${col} IS NULL`;
      case "notnull":
        return `${col} IS NOT NULL`;
      case "empty":
        return `(${col} IS NULL OR ${dialect.castToText(col)} = '')`;
      case "nempty":
        return `(${col} IS NOT NULL AND ${dialect.castToText(col)} <> '')`;
      case "contains":
        return like(col, `%${esc(f.value)}%`);
      case "ncontains":
        return `(${col} IS NULL OR NOT ${like(col, `%${esc(f.value)}%`)})`;
      case "startswith":
        return like(col, `${esc(f.value)}%`);
      case "endswith":
        return like(col, `%${esc(f.value)}`);
      case "regex":
        return dialect.regexMatch(col, push(f.value));
      case "eq":
        if (dateOnly) return `(${col} >= ${push(dayStart(String(f.value)))} AND ${col} < ${push(dayStart(nextDay(String(f.value))))})`;
        return `${col} = ${push(f.value)}`;
      case "neq":
        return `(${col} IS NULL OR ${col} <> ${push(f.value)})`;
      case "gt":
      case "gte":
      case "lt":
      case "lte": {
        if (dateOnly) {
          const date = String(f.value);
          const bound = f.op === "gt" || f.op === "lte" ? dayStart(nextDay(date)) : dayStart(date);
          return `${col} ${{ gt: ">=", gte: ">=", lt: "<", lte: "<" }[f.op]} ${push(bound)}`;
        }
        return `${col} ${{ gt: ">", gte: ">=", lt: "<", lte: "<=" }[f.op]} ${push(f.value)}`;
      }
      case "between": {
        if (timestamp && (isDateOnly(f.value) || isDateOnly(f.value2))) {
          const from = push(isDateOnly(f.value) ? dayStart(String(f.value)) : f.value);
          if (isDateOnly(f.value2)) return `(${col} >= ${from} AND ${col} < ${push(dayStart(nextDay(String(f.value2))))})`;
          return `(${col} >= ${from} AND ${col} <= ${push(f.value2)})`;
        }
        return `${col} BETWEEN ${push(f.value)} AND ${push(f.value2)}`;
      }
      case "in":
        return `${col} IN (${(f.values ?? []).map((v) => push(v)).join(", ")})`;
      default:
        return null;
    }
  }

  const filterParts = state.filters.conditions.map(condition).filter((p): p is string => !!p);
  const where: string[] = [];
  if (filterParts.length > 0) {
    where.push(`(${filterParts.map((p) => `(${p})`).join(state.filters.combinator === "or" ? " OR " : " AND ")})`);
  }
  const term = state.search.trim();
  if (term && columns.length > 0) {
    where.push(`(${columns.map((c) => like(dialect.quoteIdent(c.name), `%${esc(term)}%`)).join(" OR ")})`);
  }
  const sort = state.sort && typeOf.has(state.sort.column) ? state.sort : null;

  return {
    shape: {
      ...(where.length > 0 && { where: where.join(" AND ") }),
      ...(sort && { orderBy: `${dialect.quoteIdent(sort.column)} ${sort.dir === "desc" ? "DESC" : "ASC"}` }),
    },
    params,
  };
}

function text(value: unknown): string {
  if (value === null || value === undefined) return "";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

function compare(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return text(a).localeCompare(text(b), undefined, { numeric: true });
}

function matches(row: Record<string, unknown>, f: FilterCondition): boolean {
  const value = row[f.column];
  const hay = text(value).toLowerCase();
  const needle = text(f.value).toLowerCase();
  switch (f.op) {
    case "null":
      return value === null || value === undefined;
    case "notnull":
      return value !== null && value !== undefined;
    case "empty":
      return hay === "";
    case "nempty":
      return hay !== "";
    case "contains":
      return hay.includes(needle);
    case "ncontains":
      return !hay.includes(needle);
    case "startswith":
      return hay.startsWith(needle);
    case "endswith":
      return hay.endsWith(needle);
    case "regex":
      try {
        return new RegExp(text(f.value), "i").test(text(value));
      } catch {
        return false;
      }
    case "eq":
      return compare(value, f.value) === 0;
    case "neq":
      return compare(value, f.value) !== 0;
    case "gt":
      return compare(value, f.value) > 0;
    case "gte":
      return compare(value, f.value) >= 0;
    case "lt":
      return compare(value, f.value) < 0;
    case "lte":
      return compare(value, f.value) <= 0;
    case "between":
      return compare(value, f.value) >= 0 && compare(value, f.value2) <= 0;
    case "in":
      return (f.values ?? []).some((v) => compare(value, v) === 0);
    default:
      return true;
  }
}

export function applyViewStateLocally(result: QueryResult, state: ViewQueryState): QueryResult {
  const conditions = state.filters.conditions.filter((c) => result.columns.some((col) => col.name === c.column) && isComplete(c));
  const term = state.search.trim().toLowerCase();
  let rows = result.rows.filter((row) => {
    if (conditions.length > 0) {
      const passes = state.filters.combinator === "or" ? conditions.some((c) => matches(row, c)) : conditions.every((c) => matches(row, c));
      if (!passes) return false;
    }
    return !term || result.columns.some((c) => text(row[c.name]).toLowerCase().includes(term));
  });
  const sort = state.sort;
  if (sort) {
    const dir = sort.dir === "desc" ? -1 : 1;
    rows = rows.toSorted((a, b) => dir * compare(a[sort.column], b[sort.column]));
  }
  return { ...result, rows, rowCount: rows.length };
}
