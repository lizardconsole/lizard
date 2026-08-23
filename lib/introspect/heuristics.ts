// UI heuristics derived from the schema model (§5.1). Overrides refine these;
// nothing here is mandatory config.
import { search } from "fast-fuzzy";
import type { ColumnInfo, ColumnOverride, ColumnOptionEntry, IndexInfo, TableInfo } from "@/lib/types";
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

// Postgres array columns report data_type = "ARRAY" and udt_name = "_<elem>"
// (e.g. "_int4" for int[]). Element udt is the name minus the leading "_".
export function isArrayColumn(col: ColumnInfo): boolean {
  return col.dataType === "ARRAY" || col.udtName.startsWith("_");
}
export function arrayElementUdt(col: ColumnInfo): string {
  return col.udtName.startsWith("_") ? col.udtName.slice(1) : col.udtName;
}
const READONLY_NAME_PATTERNS = /^(created_at|updated_at|inserted_at|modified_at)$/i;
const REDACTED_NAME_PATTERNS = /password|passwd|pwd|secret|token|api_key|apikey|access_key|private_key|credential/i;
const DISPLAY_NAME_CANDIDATES = ["name", "title", "label", "email", "username", "slug"];

// A table's real primary key if it has one, otherwise its first unique
// constraint — Laravel-style pivot tables (user_id, post_id, no declared PK)
// commonly have a unique composite index instead. Returns [] if neither
// exists, meaning no single row can be reliably targeted for edit/delete.
// The columns an unfiltered ORDER BY or equality filter can ride an index on:
// the leading key column of each non-partial index. A trailing composite
// column doesn't qualify — a btree is ordered by its first column only, so
// ORDER BY on the second forces a full sort.
export function leadingIndexColumns(indexes: IndexInfo[]): string[] {
  const lead = new Set<string>();
  for (const idx of indexes) {
    const first = idx.columns[0];
    if (!idx.partial && first && first !== "(expression)") lead.add(first);
  }
  return [...lead];
}

export function effectiveKey(table: TableInfo): string[] {
  if (table.primaryKey.length > 0) return table.primaryKey;
  return table.uniqueConstraints[0] ?? [];
}

export function findColumn(table: TableInfo, name: string): ColumnInfo | undefined {
  return table.columns.find((c) => c.name === name);
}

export function hasColumn(table: TableInfo, name: string): boolean {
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
      enumValues: null,
      enumSchema: null,
      arrayElementEnumSchema: null,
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

export function guessDisplayColumn(table: TableInfo): string | null {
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

export function guessReadonly(table: TableInfo, col: ColumnInfo): boolean {
  if (col.isGenerated) return true;
  if (READONLY_NAME_PATTERNS.test(col.name)) return true;
  return false;
}

// Whether a column looks like it holds a secret (password/token/api key/...)
// and should default to masked display absent an explicit override.
export function guessRedacted(col: ColumnInfo): boolean {
  return REDACTED_NAME_PATTERNS.test(col.name);
}

export function guessWidget(table: TableInfo, col: ColumnInfo): Widget {
  // A single-column FK is flagged via ColumnMeta.ref (see useTableMeta.tsx),
  // not a dedicated widget — every consumer that cares already checks `ref`,
  // so the column just gets its normal type-based widget here.
  if (col.enumValues && col.enumValues.length > 0) return "select";
  const check = table.checkConstraints.find((c) => c.inColumn === col.name && c.inValues);
  if (check) return "select";

  // arrays first — an array's udt_name ("_int4") would otherwise fall through
  if (isArrayColumn(col)) return "array";
  if (col.udtName === "bool") return "toggle";
  if (col.udtName === "date") return "date";
  if (col.udtName.startsWith("timestamp")) return "datetime";
  if (["json", "jsonb"].includes(col.udtName)) return "json";
  if (col.udtName === "uuid") return "uuid";
  if (col.udtName === "bytea") return "bytea";
  if (col.udtName === "interval") return "interval";
  if (RANGE_UDTS.has(col.udtName)) return "range";
  if (NETWORK_UDTS.has(col.udtName)) return "network";
  if (NUMERIC_UDTS.has(col.udtName)) return "number";
  if (col.udtName === "text" && (col.maxLength === null || col.maxLength > 255)) return "textarea";
  return "text";
}

export function selectOptions(table: TableInfo, col: ColumnInfo): string[] | null {
  if (col.enumValues && col.enumValues.length > 0) return col.enumValues;
  const check = table.checkConstraints.find((c) => c.inColumn === col.name && c.inValues);
  return check?.inValues ?? null;
}

export function optionValue(o: ColumnOptionEntry): string {
  return typeof o === "string" ? o : o.name;
}

export function optionLabel(o: ColumnOptionEntry): string | null {
  return typeof o === "string" ? null : o.label;
}

// Splits a ColumnOverride.options entry into the plain value list and a
// value -> label map. When the column is enum-like natively, the override
// only ever attaches labels on top of the native value list (it can't add
// or remove values there — see column-overrides-editor.tsx's OptionsEditor);
// otherwise the override IS the full value list.
export function resolveOptions(
  table: TableInfo,
  col: ColumnInfo,
  override: ColumnOptionEntry[] | null | undefined,
): { options: string[] | null; optionLabels: Record<string, string> | null } {
  const native = selectOptions(table, col);
  const options = native ?? (override?.length ? override.map(optionValue) : null);
  if (!override?.length) return { options, optionLabels: null };
  const labels = Object.fromEntries(
    override
      .filter((o): o is { name: string; label: string } => typeof o !== "string")
      .map((o) => [o.name, o.label]),
  );
  return { options, optionLabels: Object.keys(labels).length ? labels : null };
}

// Humanize a snake_case identifier into a label.
export function humanize(identifier: string): string {
  // Mongo's own primary key: the "_id" suffix-stripping below would
  // otherwise consume the entire name and leave an empty label.
  if (identifier === "_id") return "ID";
  return identifier
    .replace(/_id$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

// Common name patterns for "last updated" timestamp columns.
const UPDATED_AT_RE = /^(last_?)?(updated|modified|changed)(_at|_date|_on|_time|_ts)?$/i;
const TIMESTAMP_TYPES = new Set(["timestamp", "timestamptz"]);

/** Returns the name of the first timestamp column that looks like an
 *  "updated at" marker, or `null` if none is found. */
export function findUpdatedAtColumn(columns: ColumnInfo[]): string | null {
  return columns.find((c) => TIMESTAMP_TYPES.has(c.udtName) && UPDATED_AT_RE.test(c.name))?.name ?? null;
}

// Singular form of a table name, for matching it against an FK column name
// (`customers` → `customer_id`). Only the English patterns that actually show
// up in table names — a naive `s`-strip mangles `addresses` into `addresse`
// and `status` into `statu`.
function singularize(name: string): string {
  if (/[^aeiou]ies$/i.test(name)) return name.slice(0, -3) + "y";
  if (/(ss|us|is)$/i.test(name)) return name; // status, address, analysis — already singular-ish
  if (/(ch|sh|ss|x|z|s)es$/i.test(name)) return name.slice(0, -2);
  if (/s$/i.test(name)) return name.slice(0, -1);
  return name;
}

// A column only qualifies as an FK candidate if it's *named* like one: an
// `_id`/`Id` suffix. Fuzzy-matching every column instead (the previous
// approach) reliably produced nonsense — `uuid` and even `created_at` scored
// above the cutoff against a query of `user_id`, so picking a target table
// pre-filled the join with a column that has nothing to do with it.
const FK_SUFFIX_RE = /[_-]?[iI][dD]$/;

// How close a candidate's stem has to be to the target table's singular name
// before it's offered. Tuned against the abbreviation case that motivates
// fuzzy matching at all (`cust_id` → `customers`) while still rejecting a
// merely-adjacent name (`client_id` → `customers`).
const FUZZY_MIN_SCORE = 0.5;

/**
 * Guesses the join columns when a target table is picked for a virtual
 * relationship. Returns `from: ""` when no source column plausibly references
 * the target — an empty picker the user fills in is the honest answer, and far
 * cheaper to correct than a confidently wrong pre-filled one.
 */
export function guessRelationshipColumns(
  sourceColumnNames: string[],
  targetColumnNames: string[],
  targetTableName: string,
  targetPk: string,
): { from: string; to: string } {
  const singularT = singularize(targetTableName);

  // Exact conventional names first — no fuzziness needed, and a `<table>_id`
  // present in the source table is never the wrong answer.
  const exactFrom =
    sourceColumnNames.find((n) => n.toLowerCase() === `${singularT.toLowerCase()}_id`) ??
    sourceColumnNames.find((n) => n.toLowerCase() === `${targetTableName.toLowerCase()}_id`) ??
    sourceColumnNames.find((n) => n.toLowerCase() === `${singularT.toLowerCase()}id`) ??
    "";

  let guessFrom = exactFrom;
  if (!guessFrom) {
    // Fuzzy-match only the id-suffixed columns, and only on their stem
    // (`cust_id` → `cust`), so the shared `_id` suffix can't inflate the score
    // of a column whose stem is unrelated.
    const candidates = sourceColumnNames.filter((n) => FK_SUFFIX_RE.test(n) && !/^[_-]?[iI][dD]$/.test(n));
    const stems = candidates.map((n) => n.replace(FK_SUFFIX_RE, ""));
    const [best] = search(singularT, stems, { returnMatchData: true, threshold: FUZZY_MIN_SCORE });
    if (best) guessFrom = candidates[stems.indexOf(best.item)] ?? "";
  }

  // The target side is the referenced key, not a fuzzy match: a virtual FK
  // points at the target's primary key in all but a handful of cases, and when
  // it doesn't, the source column's own name matching a target column is the
  // only other signal worth acting on.
  const guessTo =
    (targetPk && targetColumnNames.includes(targetPk) ? targetPk : "") ||
    (guessFrom && targetColumnNames.includes(guessFrom) ? guessFrom : "") ||
    targetPk;

  return { from: guessFrom, to: guessTo };
}
