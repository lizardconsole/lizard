import type { TimeRange } from "@/lib/date";
import { search } from "fast-fuzzy";
import type { ColumnInfo, ColumnOverride, ColumnOptionEntry, IndexInfo, TableInfo, TableShape } from "@/lib/types";
import { type Widget } from "../data/widgets";
export type { Widget };

export const NUMERIC_UDTS = new Set(["int2", "int4", "int8", "float4", "float8", "numeric", "money", "oid"]);

export const TEXT_UDTS = new Set(["varchar", "text", "bpchar", "char", "name", "citext", "enum"]);
const RANGE_UDTS = new Set([
  "int4range",
  "int8range",
  "numrange",
  "tsrange",
  "tstzrange",
  "daterange",
  "int4multirange",
  "int8multirange",
  "nummultirange",
  "tsmultirange",
  "tstzmultirange",
  "datemultirange",
]);
const NETWORK_UDTS = new Set(["inet", "cidr", "macaddr", "macaddr8"]);

export function isArrayColumn(col: Pick<ColumnInfo, "dataType" | "udtName">): boolean {
  return col.dataType === "ARRAY" || col.udtName.startsWith("_");
}
export function arrayElementUdt(col: Pick<ColumnInfo, "udtName">): string {
  return col.udtName.startsWith("_") ? col.udtName.slice(1) : col.udtName;
}
const REDACTED_NAME_PATTERNS = /password|passwd|pwd|secret|token|api_key|apikey|access_key|private_key|credential/i;
const DISPLAY_NAME_CANDIDATES = ["name", "title", "label", "email", "username", "slug"];

export function leadingIndexColumns(indexes: IndexInfo[]): string[] {
  const lead = new Set<string>();
  for (const idx of indexes) {
    const first = idx.columns[0];
    if (!idx.partial && !idx.invalid && first && first !== "(expression)") lead.add(first);
  }
  return [...lead];
}

export interface KeyedTable {
  primaryKey: string[];
  uniqueConstraints?: string[][];
}

export function effectiveKey(table: KeyedTable): string[] {
  if (table.primaryKey.length > 0) return table.primaryKey;
  return table.uniqueConstraints?.[0] ?? [];
}

export function findColumn(table: TableShape, name: string): ColumnInfo | undefined {
  return table.columns.find((c) => c.name === name);
}

export function hasColumn(table: TableShape, name: string): boolean {
  return findColumn(table, name) !== undefined;
}

export function promoteColumns(table: TableInfo, overrides: ColumnOverride[]): TableInfo {
  const promoted = new Set<string>();
  const newColumns: ColumnInfo[] = [];
  for (const o of overrides) {
    if (!o.extra.virtual || table.columns.some((c) => c.name === o.column) || promoted.has(o.column)) continue;
    promoted.add(o.column);

    let inferredType = "text";
    const widget = o.widget;
    if (widget === "number" || widget === "currency" || widget === "percent" || widget === "rating") {
      inferredType = "numeric";
    } else if (widget === "toggle") {
      inferredType = "bool";
    } else if (widget === "date") {
      inferredType = "date";
    } else if (widget === "datetime") {
      inferredType = "timestamp";
    } else if (widget === "json") {
      inferredType = "jsonb";
    } else if (widget === "array") {
      inferredType = "array";
    }

    newColumns.push({
      name: o.column,
      dataType: inferredType,
      udtName: inferredType,
      nullable: true,
      default: null,
      isGenerated: true,
      virtual: true,
      ordinal: table.columns.length + newColumns.length,
      comment: null,
      enum: null,
      maxLength: null,
      numeric: null,
    });
  }
  if (newColumns.length === 0) return table;
  return {
    ...table,
    columns: [...table.columns, ...newColumns],
  };
}

export function guessDisplayColumn(table: TableShape): string | null {
  const cols = table.columns;
  for (const cand of DISPLAY_NAME_CANDIDATES) {
    const hit = cols.find((c) => c.name.toLowerCase() === cand);
    if (hit) return hit.name;
  }
  const key = effectiveKey(table);
  const firstText = cols.find((c) => ["text", "varchar", "bpchar"].includes(c.udtName) && !key.includes(c.name));
  if (firstText) return firstText.name;
  return key[0] ?? cols[0]?.name ?? null;
}

export function guessReadonly(_table: TableShape, col: ColumnInfo): boolean {
  return col.isGenerated;
}

export function guessRedacted(col: ColumnInfo): boolean {
  return REDACTED_NAME_PATTERNS.test(col.name);
}

export function guessWidget(table: TableShape, col: ColumnInfo): Widget {
  if (col.enum?.values.length) return "select";
  const check = table.checkConstraints.find((c) => c.inColumn === col.name && c.inValues);
  if (check) return "select";

  if (isArrayColumn(col)) return ["json", "jsonb"].includes(arrayElementUdt(col)) ? "json" : "array";
  if (col.udtName === "bool") return "toggle";
  if (col.udtName === "date") return "date";
  if (col.udtName.startsWith("timestamp")) return "datetime";
  if (["json", "jsonb", "geometry"].includes(col.udtName)) return "json";
  if (col.udtName === "uuid") return "uuid";
  if (col.udtName === "bytea") return "bytea";
  if (col.udtName === "interval") return "interval";
  if (RANGE_UDTS.has(col.udtName)) return "range";
  if (NETWORK_UDTS.has(col.udtName)) return "network";
  if (NUMERIC_UDTS.has(col.udtName)) return "number";
  if (col.udtName === "text" && (col.maxLength === null || col.maxLength > 255)) return "textarea";
  return "text";
}

export function isKanbanGroupable(widget: Widget, options: readonly ColumnOptionEntry[] | null): boolean {
  if (widget === "select" || widget === "toggle") return true;
  return !!options && options.length > 0;
}

export function isNamedEnum(col: ColumnInfo): boolean {
  if (!col.enum?.schema) return false;
  return col.enum.values.length > 0 && !col.enum.values.includes("");
}

export function selectOptions(table: TableShape, col: ColumnInfo | null): string[] | null {
  if (!col) return null;
  if (col.enum?.values.length) return col.enum.values;
  const check = table.checkConstraints.find((c) => c.inColumn === col.name && c.inValues);
  return check?.inValues ?? null;
}

export function optionValue(o: ColumnOptionEntry): string {
  return typeof o === "string" ? o : o.name;
}

export function optionLabel(o: ColumnOptionEntry): string | null {
  return typeof o === "string" ? null : o.label;
}

export function resolveOptions(
  table: TableShape,
  col: ColumnInfo,
  override: ColumnOptionEntry[] | null | undefined,
): ColumnOptionEntry[] | null {
  const native = selectOptions(table, col);
  if (!native) return override?.length ? override : null;
  const labelOf = new Map(override?.flatMap((o) => (typeof o === "string" ? [] : [[o.name, o.label] as const])));
  return native.map((name) => {
    const label = labelOf.get(name);
    return label ? { name, label } : name;
  });
}

export function optionLabelFor(options: ColumnOptionEntry[] | null, value: string): string | null {
  const match = options?.find((o) => optionValue(o) === value);
  return match ? optionLabel(match) : null;
}

export function humanize(identifier: string): string {
  if (identifier === "_id") return "ID";
  return identifier
    .replace(/_id$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export namespace humanize {
  const BYTE_UNITS = ["KB", "MB", "GB", "TB", "PB"];
  const TIME_UNITS: [number, string][] = [
    [86_400_000, "day"],
    [3_600_000, "hour"],
    [60_000, "minute"],
    [1_000, "second"],
    [1, "millisecond"],
  ];

  function roundBytes(value: number): number {
    const digits = value < 10 ? 1 : 0;
    return Number(value.toFixed(digits));
  }

  export function bytes(n: number): string {
    if (n < 1024) return `${n} B`;
    let value = n / 1024;
    let unit = 0;
    while (roundBytes(value) >= 1024 && unit < BYTE_UNITS.length - 1) {
      value /= 1024;
      unit++;
    }
    return `${value.toFixed(roundBytes(value) < 10 ? 1 : 0)} ${BYTE_UNITS[unit]}`;
  }

  export function duration(ms: number): string {
    for (const [size, name] of TIME_UNITS) {
      const value = Math.round((ms / size) * 10) / 10;
      if (value >= 1 || size === 1) return `${value} ${name}${value === 1 ? "" : "s"}`;
    }
    return `${ms} milliseconds`;
  }
}

const UPDATED_AT_RE = /^(last_?)?(updated|modified|changed)(_at|_date|_on|_time|_ts)?$/i;
const TIMESTAMP_TYPES = new Set(["timestamp", "timestamptz"]);

export function findUpdatedAtColumn(columns: ColumnInfo[]): string | null {
  return columns.find((c) => TIMESTAMP_TYPES.has(c.udtName) && UPDATED_AT_RE.test(c.name))?.name ?? null;
}

function singularize(name: string): string {
  if (/[^aeiou]ies$/i.test(name)) return name.slice(0, -3) + "y";
  if (/(ss|us|is)$/i.test(name)) return name;
  if (/(ch|sh|ss|x|z|s)es$/i.test(name)) return name.slice(0, -2);
  if (/s$/i.test(name)) return name.slice(0, -1);
  return name;
}

const FK_SUFFIX_RE = /[_-]?[iI][dD]$/;

const FUZZY_MIN_SCORE = 0.5;

export function guessRelationshipColumns(
  sourceColumnNames: string[],
  targetColumnNames: string[],
  targetTableName: string,
  targetPk: string,
): TimeRange {
  const singularT = singularize(targetTableName);

  const exactFrom =
    sourceColumnNames.find((n) => n.toLowerCase() === `${singularT.toLowerCase()}_id`) ??
    sourceColumnNames.find((n) => n.toLowerCase() === `${targetTableName.toLowerCase()}_id`) ??
    sourceColumnNames.find((n) => n.toLowerCase() === `${singularT.toLowerCase()}id`) ??
    "";

  let guessFrom = exactFrom;
  if (!guessFrom) {
    const candidates = sourceColumnNames.filter((n) => FK_SUFFIX_RE.test(n) && !/^[_-]?[iI][dD]$/.test(n));
    const stems = candidates.map((n) => n.replace(FK_SUFFIX_RE, ""));
    const [best] = search(singularT, stems, { returnMatchData: true, threshold: FUZZY_MIN_SCORE });
    if (best) guessFrom = candidates[stems.indexOf(best.item)] ?? "";
  }

  const guessTo =
    (targetPk && targetColumnNames.includes(targetPk) ? targetPk : "") ||
    (guessFrom && targetColumnNames.includes(guessFrom) ? guessFrom : "") ||
    targetPk;

  return { from: guessFrom, to: guessTo };
}
