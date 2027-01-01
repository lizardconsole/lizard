import type { TableInfo } from "@/lib/types";
import { isArrayColumn, arrayElementUdt, NUMERIC_UDTS, TEXT_UDTS } from "@/lib/introspect/heuristics";
import { dayStart, isDateOnly, nextDay } from "@/lib/date";
import type { Dialect } from "@/app/api/database/driver";
import { renderColumnRef } from "@/lib/data/column-sql";

export type FilterOp =
  | "eq"
  | "neq"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "contains"
  | "ncontains"
  | "startswith"
  | "endswith"
  | "between"
  | "in"
  | "empty"
  | "nempty"
  | "null"
  | "notnull"
  | "regex"
  | "arraycontains"
  | "arrayoverlap"
  | "jsonbcontains";

export interface FilterCondition {
  column: string;
  op: FilterOp;
  value?: string | boolean | number | undefined;
  value2?: string | number | undefined;
  values?: string[] | undefined;
}

export type Combinator = "and" | "or";

export interface FilterSet {
  combinator: Combinator;
  conditions: FilterCondition[];
}

export const NO_VALUE_OPS: FilterOp[] = ["empty", "nempty", "null", "notnull"];

interface CastType {
  type: string;
  schema: string | null;
}

interface WhereClause {
  clause: string;
  values: unknown[];
}

function isEmptyValue(v: string | boolean | number | undefined): boolean {
  return v === undefined || v === "";
}

export function isComplete(c: FilterCondition): boolean {
  if (NO_VALUE_OPS.includes(c.op)) return true;
  if (c.op === "between") return !isEmptyValue(c.value) && !isEmptyValue(c.value2);
  if (c.op === "in" || c.op === "arraycontains" || c.op === "arrayoverlap") return !!c.values && c.values.length > 0;
  return !isEmptyValue(c.value);
}

function castType(table: TableInfo, column: string): CastType {
  const col = table.columns.find((c) => c.name === column);
  const type = (col?.udtName ?? "text").replace(/[^a-z0-9_ ]/gi, "") || "text";
  return { type, schema: col?.enum?.schema ?? null };
}

function bindsNative(cast: string, value: unknown): boolean {
  return (
    (cast === "bool" && typeof value === "boolean") ||
    (NUMERIC_UDTS.has(cast) && typeof value === "number") ||
    (TEXT_UDTS.has(cast) && typeof value === "string")
  );
}

function isTimestampColumn(table: TableInfo, column: string): boolean {
  return !!table.columns.find((c) => c.name === column)?.udtName.startsWith("timestamp");
}

export function buildFilterClause(
  table: TableInfo,
  conditions: FilterCondition[],
  combinator: Combinator,
  dialect: Dialect,
  startIndex = 0,
  tagColumns: Set<string> = new Set(),
): WhereClause {
  const parts: string[] = [];
  const values: unknown[] = [];
  const push = (v: unknown) => {
    values.push(v);
    return dialect.placeholder(startIndex + values.length);
  };
  const bindOrCast = (cast: CastType, raw: unknown) =>
    bindsNative(cast.type, raw) ? push(raw) : dialect.cast(push(String(raw)), cast.type, cast.schema);

  for (const f of conditions) {
    const colInfo = table.columns.find((c) => c.name === f.column);
    if (!colInfo) continue;
    if (!isComplete(f)) continue;
    const col = renderColumnRef(dialect, colInfo);
    const cast = castType(table, f.column);
    const isTimestampCol = isTimestampColumn(table, f.column);

    switch (f.op) {
      case "null":
        parts.push(`${col} IS NULL`);
        break;
      case "notnull":
        parts.push(`${col} IS NOT NULL`);
        break;
      case "empty":
        parts.push(`(${col} IS NULL OR ${dialect.castToText(col)} = '')`);
        break;
      case "nempty":
        parts.push(`(${col} IS NOT NULL AND ${dialect.castToText(col)} <> '')`);
        break;
      case "contains":
        parts.push(dialect.caseInsensitiveLike(col, push(`%${escapeLike(f.value as string, dialect.likeEscapeChar)}%`)));
        break;
      case "ncontains":
        parts.push(
          `(${col} IS NULL OR NOT ${dialect.caseInsensitiveLike(col, push(`%${escapeLike(f.value as string, dialect.likeEscapeChar)}%`))})`,
        );
        break;
      case "startswith":
        parts.push(dialect.caseInsensitiveLike(col, push(`${escapeLike(f.value as string, dialect.likeEscapeChar)}%`)));
        break;
      case "endswith":
        parts.push(dialect.caseInsensitiveLike(col, push(`%${escapeLike(f.value as string, dialect.likeEscapeChar)}`)));
        break;
      case "eq":
        if (isTimestampCol && isDateOnly(f.value)) {
          const from = bindOrCast(cast, dayStart(String(f.value)));
          const to = bindOrCast(cast, dayStart(nextDay(String(f.value))));
          parts.push(`(${col} >= ${from} AND ${col} < ${to})`);
        } else {
          parts.push(`${col} = ${bindOrCast(cast, f.value)}`);
        }
        break;
      case "neq":
        parts.push(`(${col} IS NULL OR ${col} <> ${bindOrCast(cast, f.value)})`);
        break;
      case "gt":
      case "gte":
      case "lt":
      case "lte": {
        if (isTimestampCol && isDateOnly(f.value)) {
          const date = String(f.value);
          const bound = f.op === "gt" || f.op === "lte" ? dayStart(nextDay(date)) : dayStart(date);
          const sym = { gt: ">=", gte: ">=", lt: "<", lte: "<" }[f.op];
          parts.push(`${col} ${sym} ${bindOrCast(cast, bound)}`);
        } else {
          const sym = { gt: ">", gte: ">=", lt: "<", lte: "<=" }[f.op];
          parts.push(`${col} ${sym} ${bindOrCast(cast, f.value)}`);
        }
        break;
      }
      case "between": {
        if (isTimestampCol && (isDateOnly(f.value) || isDateOnly(f.value2))) {
          const lower = isDateOnly(f.value) ? dayStart(String(f.value)) : f.value;
          const from = bindOrCast(cast, lower);
          if (isDateOnly(f.value2)) {
            const to = bindOrCast(cast, dayStart(nextDay(String(f.value2))));
            parts.push(`(${col} >= ${from} AND ${col} < ${to})`);
          } else {
            parts.push(`(${col} >= ${from} AND ${col} <= ${bindOrCast(cast, f.value2)})`);
          }
        } else {
          const castA = bindOrCast(cast, f.value);
          const castB = bindOrCast(cast, f.value2);
          parts.push(`${col} BETWEEN ${castA} AND ${castB}`);
        }
        break;
      }
      case "in": {
        const arr = (f.values ?? []).map(String);
        if (dialect.supportsArrays) {
          parts.push(`${col} = ANY(${dialect.cast(push(arr), `${cast.type}[]`, cast.schema)})`);
        } else {
          parts.push(`${col} IN (${arr.map((val) => bindOrCast(cast, val)).join(", ")})`);
        }
        break;
      }
      case "regex":
        parts.push(dialect.regexMatch(col, push(f.value!)));
        break;
      case "arraycontains":
      case "arrayoverlap": {
        const arr = (f.values ?? []).map(String);
        if (tagColumns.has(f.column)) {
          if (dialect.engine === "postgres") {
            const sym = f.op === "arraycontains" ? "?&" : "?|";
            parts.push(`${dialect.cast(col, "jsonb")} ${sym} ${dialect.cast(push(arr), "text[]")}`);
          } else if (dialect.engine === "mysql") {
            const fn = f.op === "arraycontains" ? "JSON_CONTAINS" : "JSON_OVERLAPS";
            parts.push(`(JSON_VALID(${col}) AND ${fn}(${col}, ${push(JSON.stringify(arr))}))`);
          }
          break;
        }
        if (!dialect.supportsArrays) continue;
        const colInfo = table.columns.find((c) => c.name === f.column)!;
        const isArray = isArrayColumn(colInfo);
        const elemCast = isArray ? arrayElementUdt(colInfo) : "text";
        const elemSchema = isArray ? (colInfo.enum?.schema ?? null) : null;
        const sym = f.op === "arraycontains" ? "@>" : "&&";
        parts.push(`${col} ${sym} ${dialect.cast(push(arr), `${elemCast}[]`, elemSchema)}`);
        break;
      }
      case "jsonbcontains":
        if (dialect.engine === "postgres") {
          parts.push(`${col} @> ${dialect.cast(push(f.value!), "jsonb")}`);
        } else if (dialect.engine === "mysql") {
          parts.push(`JSON_CONTAINS(${col}, ${push(f.value!)})`);
        }
        break;
    }
  }

  if (parts.length === 0) return { clause: "", values: [] };
  const glue = combinator === "or" ? " OR " : " AND ";
  return { clause: parts.map((p) => `(${p})`).join(glue), values };
}

export function escapeLike(s: string, escapeChar: string): string {
  const re = new RegExp(`[${escapeChar.replace(/\\/g, "\\\\")}%_]`, "g");
  return s.replace(re, (m) => `${escapeChar}${m}`);
}
