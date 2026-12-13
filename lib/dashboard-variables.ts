import { format, subDays } from "date-fns";
import type { DashboardVariable, QueryDialect, QueryResult, SqlDialect, VariableOption } from "@/lib/types";
import { quoteIdentifier } from "@/lib/utils";
import { dayEnd, dayStart, isDateOnly } from "@/lib/date";
import { DEFAULT_RANGE, resolveTimeRange, toTimeRange, type DatetimeDefault, type TimeRange } from "@/lib/date-presets";

export const DATETIME_VARIABLE_NAME = "datetime";
export const DATETIME_VARIABLE_LABEL = "Date range";

export const DEFAULT_AUTOCOMPLETE_LIMIT = 20;
export const PREVIEW_ROW_LIMIT = 50;

interface DateRangeParamKeys {
  fromKey: string;
  toKey: string;
}

export function defaultDatetimeVariable(stored?: DatetimeDefault | null): Extract<DashboardVariable, { type: "daterange" }> {
  const range = toTimeRange(stored ?? DEFAULT_RANGE);
  return {
    name: DATETIME_VARIABLE_NAME,
    label: DATETIME_VARIABLE_LABEL,
    type: "daterange",
    ...range,
    includeTime: true,
  };
}

export function applySearchParamsToDatetime(
  dt: Extract<DashboardVariable, { type: "daterange" }>,
  params: URLSearchParams,
): Extract<DashboardVariable, { type: "daterange" }> {
  return { ...dt, from: params.get("from") || dt.from, to: params.get("to") || dt.to };
}

export function sameVariableValue(a: DashboardVariable, b: DashboardVariable | undefined): boolean {
  if (!b || a.type !== b.type) return false;
  if (a.type === "daterange" && b.type === "daterange") return a.from === b.from && a.to === b.to;
  if (a.type === "multiselect" && b.type === "multiselect") {
    return a.values.length === b.values.length && a.values.every((value, i) => value === b.values[i]);
  }
  if ("value" in a && "value" in b) return a.value === b.value;
  return false;
}

export function withDatetimeInSearchParams(
  base: URLSearchParams,
  dt: Extract<DashboardVariable, { type: "daterange" }>,
  defaultDt: Extract<DashboardVariable, { type: "daterange" }>,
): URLSearchParams {
  const params = new URLSearchParams(base);
  if (sameVariableValue(dt, defaultDt)) {
    params.delete("from");
    params.delete("to");
    return params;
  }
  if (dt.from) params.set("from", dt.from);
  else params.delete("from");
  if (dt.to) params.set("to", dt.to);
  else params.delete("to");
  return params;
}

export function referencesVariable(sql: string, name: string): boolean {
  return new RegExp(`\\$\\{${name}(?:\\.(?:from|to))?\\}`).test(sql);
}

export type SelectVariable = Extract<DashboardVariable, { type: "select" }>;
export type MultiselectVariable = Extract<DashboardVariable, { type: "multiselect" }>;
export type AutocompleteVariable = Extract<DashboardVariable, { type: "autocomplete" }>;

export function hasOptionList(v: DashboardVariable): v is SelectVariable | MultiselectVariable {
  return v.type === "select" || v.type === "multiselect";
}

export function variableSourceSql(v: DashboardVariable): string | null {
  if (v.type === "autocomplete") return v.sql;
  if (hasOptionList(v) && v.source.kind === "query") return v.source.sql;
  return null;
}

export function usedVariables(sql: string, variables: DashboardVariable[]): DashboardVariable[] {
  return variables.filter((v) => referencesVariable(sql, v.name));
}

export function optionParents(variable: DashboardVariable, variables: DashboardVariable[]): DashboardVariable[] {
  const sql = variableSourceSql(variable);
  if (!sql) return [];
  return usedVariables(
    sql,
    variables.filter((v) => v.name !== variable.name),
  );
}

export function dependentVariableNames(name: string, variables: DashboardVariable[]): Set<string> {
  const dependents = new Set<string>();
  const queue = [name];
  while (queue.length > 0) {
    const parent = queue.pop()!;
    for (const v of variables) {
      const sql = variableSourceSql(v);
      if (v.name !== name && !dependents.has(v.name) && sql && referencesVariable(sql, parent)) {
        dependents.add(v.name);
        queue.push(v.name);
      }
    }
  }
  return dependents;
}

export const RESERVED_VARIABLE_NAMES = new Set([DATETIME_VARIABLE_NAME, "q"]);

export function variablesProblem(variables: DashboardVariable[]): string | null {
  const seen = new Set<string>();
  for (const v of variables) {
    if (RESERVED_VARIABLE_NAMES.has(v.name)) return `“${v.name}” is a built-in variable name; pick another.`;
    if (seen.has(v.name)) return `Two variables are named “${v.name}”.`;
    seen.add(v.name);
    const sql = variableSourceSql(v);
    if (sql && referencesVariable(sql, v.name)) return `The option query of “${v.name}” uses \${${v.name}} itself.`;
  }

  const parents = new Map(variables.map((v) => [v.name, optionParents(v, variables).map((p) => p.name)]));
  const finished = new Set<string>();
  function findLoop(name: string, path: string[]): string[] | null {
    const start = path.indexOf(name);
    if (start >= 0) return [...path.slice(start), name];
    if (finished.has(name)) return null;
    for (const parent of parents.get(name) ?? []) {
      const loop = findLoop(parent, [...path, name]);
      if (loop) return loop;
    }
    finished.add(name);
    return null;
  }
  for (const v of variables) {
    const loop = findLoop(v.name, []);
    if (loop) return `Option queries wait on each other in a loop: ${loop.join(" → ")}.`;
  }
  return null;
}

export function optionsFromResult(
  result: QueryResult,
  valueField: string | undefined,
  labelField: string | undefined,
  descriptionField?: string | null,
): VariableOption[] {
  const valueCol = valueField ?? result.columns[0]?.name;
  const labelCol = labelField ?? valueCol;
  if (!valueCol) return [];
  const byValue = new Map<string, { label: string; description: string | undefined }>();
  for (const row of result.rows) {
    const value = String(row[valueCol]);
    if (!byValue.has(value)) {
      byValue.set(value, {
        label: labelCol ? String(row[labelCol]) : value,
        description: descriptionField ? String(row[descriptionField] ?? "") : undefined,
      });
    }
  }
  return [...byValue].map(([value, { label, description }]) => (description ? { label, value, description } : { label, value }));
}

export function clearedVariable(v: DashboardVariable): DashboardVariable {
  if (v.type === "daterange") return v;
  if (v.type === "multiselect") return { ...v, values: [] };
  return { ...v, value: "" };
}

export function isRequiredVariable(v: DashboardVariable): boolean {
  if (v.type === "select") return !v.allowEmpty;
  return false;
}

function hasVariableValue(v: DashboardVariable): boolean {
  if (v.type === "daterange") return !!v.from || !!v.to;
  if (v.type === "multiselect") return v.values.length > 0;
  return v.value.trim() !== "";
}

export function missingVariables(variables: DashboardVariable[]): DashboardVariable[] {
  return variables.filter((v) => isRequiredVariable(v) && !hasVariableValue(v));
}

function numberLiteral(value: string): string | null {
  const n = Number(value);
  return value.trim() !== "" && Number.isFinite(n) ? String(n) : null;
}

export function pruneUnusedVariables(variables: DashboardVariable[], querySqls: string[]): DashboardVariable[] {
  const byName = new Map(variables.map((v) => [v.name, v]));
  const used = new Set(variables.filter((v) => querySqls.some((sql) => referencesVariable(sql, v.name))).map((v) => v.name));
  const queue = [...used];
  while (queue.length > 0) {
    const variable = byName.get(queue.pop()!);
    const sql = variable && variableSourceSql(variable);
    if (!sql) continue;
    for (const v of variables) {
      if (!used.has(v.name) && referencesVariable(sql, v.name)) {
        used.add(v.name);
        queue.push(v.name);
      }
    }
  }
  return variables.filter((v) => used.has(v.name));
}

export function referencedVariableNames(sql: string): string[] {
  return [...new Set([...sql.matchAll(/\$\{(\w+)(?:\.(?:from|to))?\}/g)].map((m) => m[1] as string))];
}

export function variableConnections(v: DashboardVariable): string[] {
  if (v.type === "autocomplete") return v.connections;
  if (hasOptionList(v) && v.source.kind === "query") return v.source.connections;
  return [];
}

function isEmptyVariable(v: DashboardVariable): boolean {
  if (v.type === "daterange") return !v.from && !v.to;
  if (v.type === "multiselect") return v.values.length === 0;
  if (v.type === "number") return numberLiteral(v.value) === null;
  return !v.value;
}

const BLOCK_OPEN = "[[";
const BLOCK_CLOSE = "]]";

type VariableIndex = ReadonlyMap<string, DashboardVariable>;

function indexVariables(variables: DashboardVariable[]): VariableIndex {
  const index = new Map<string, DashboardVariable>();
  for (const v of variables) index.set(v.name, index.get(v.name) ?? v);
  return index;
}

function stripOptionalBlocks(sql: string, variables: VariableIndex, backslashEscapes: boolean): string {
  let out = "";
  let i = 0;

  while (i < sql.length) {
    const skipped = skipNonCode(sql, i, backslashEscapes);
    if (skipped > i) {
      out += sql.slice(i, skipped);
      i = skipped;
      continue;
    }

    if (!sql.startsWith(BLOCK_OPEN, i)) {
      out += sql[i];
      i += 1;
      continue;
    }

    const end = findBlockEnd(sql, i + BLOCK_OPEN.length, backslashEscapes);
    if (end === -1) {
      out += sql.slice(i);
      break;
    }

    const body = sql.slice(i + BLOCK_OPEN.length, end);
    out += resolveBlock(body, variables);
    i = end + BLOCK_CLOSE.length;
  }

  return out;
}

function resolveBlock(body: string, variables: VariableIndex): string {
  const referenced = body
    .matchAll(/\$\{(\w+)(?:\.(?:from|to))?\}/g)
    .map((m) => m[1] ?? "")
    .toArray();
  if (referenced.length === 0) return `${BLOCK_OPEN}${body}${BLOCK_CLOSE}`;

  const anyEmpty = referenced.some((name) => {
    const v = variables.get(name);
    return !v || isEmptyVariable(v);
  });
  return anyEmpty ? "" : body;
}

function findBlockEnd(sql: string, from: number, backslashEscapes: boolean): number {
  let i = from;
  while (i < sql.length) {
    const skipped = skipNonCode(sql, i, backslashEscapes);
    if (skipped > i) {
      i = skipped;
      continue;
    }
    if (sql.startsWith(BLOCK_CLOSE, i)) return i;
    i += 1;
  }
  return -1;
}

function skipNonCode(sql: string, i: number, backslashEscapes: boolean): number {
  const ch = sql[i];

  if (ch === "'" || ch === '"') {
    let j = i + 1;
    while (j < sql.length) {
      if (backslashEscapes && sql[j] === "\\") j += 2;
      else if (sql[j] === ch && sql[j + 1] === ch) j += 2;
      else if (sql[j] === ch) return j + 1;
      else j += 1;
    }
    return sql.length;
  }

  if (sql.startsWith("--", i)) {
    const nl = sql.indexOf("\n", i);
    return nl === -1 ? sql.length : nl;
  }

  if (sql.startsWith("/*", i)) {
    const close = sql.indexOf("*/", i + 2);
    return close === -1 ? sql.length : close + 2;
  }

  return i;
}

export function autocompleteSuggestSql(
  sql: string,
  q: string,
  dialect: QueryDialect = "postgres",
  variables: DashboardVariable[] = [],
): string {
  return substituteVariables(sql, [{ name: "q", label: "Search", type: "text", value: q }, ...variables], dialect);
}
function withoutTrailingSemicolons(sql: string): string {
  let out = sql.trimEnd();
  while (out.endsWith(";")) out = out.slice(0, -1).trimEnd();
  return out;
}

function quoteColumn(name: string, dialect: SqlDialect): string {
  return dialect === "mysql" ? `\`${name.replaceAll("`", "``")}\`` : quoteIdentifier(name);
}

export function optionLookupSql(optionsSql: string, column: string, value: string, dialect: SqlDialect): string {
  const text = dialect === "mysql" ? "CHAR" : "VARCHAR";
  return `SELECT * FROM (${withoutTrailingSemicolons(optionsSql)}) AS option_lookup WHERE CAST(${quoteColumn(column, dialect)} AS ${text}) = '${escapeSqlString(value, dialect)}'`;
}

export function withAiValidationProbes(variables: DashboardVariable[]): DashboardVariable[] {
  const today = new Date();
  return [
    ...variables,
    { name: "q", label: "Search", type: "text", value: "test" },
    {
      name: DATETIME_VARIABLE_NAME,
      label: DATETIME_VARIABLE_LABEL,
      type: "daterange",
      from: format(subDays(today, 7), "yyyy-MM-dd"),
      to: format(today, "yyyy-MM-dd"),
      includeTime: true,
    },
  ];
}

function isClearable(v: DashboardVariable): boolean {
  return v.type === "text" || v.type === "number" || v.type === "select" || v.type === "autocomplete";
}

export function withEmptyValidationProbes(variables: DashboardVariable[]): DashboardVariable[] {
  const today = new Date();
  return [
    ...variables.map((v) => (isClearable(v) ? { ...v, value: "" } : v)),
    { name: "q", label: "Search", type: "text", value: "" },
    {
      name: DATETIME_VARIABLE_NAME,
      label: DATETIME_VARIABLE_LABEL,
      type: "daterange",
      from: format(subDays(today, 7), "yyyy-MM-dd"),
      to: format(today, "yyyy-MM-dd"),
      includeTime: true,
    },
  ];
}

function escapeSqlString(value: string, dialect: QueryDialect): string {
  if (dialect === "mongo") return JSON.stringify(value).slice(1, -1).replaceAll("'", "\\'");
  const escaped = dialect === "mysql" ? value.replaceAll("\\", "\\\\") : value;
  return escaped.replaceAll("'", "''");
}

export function substituteVariables(sql: string, variables: DashboardVariable[], dialect: QueryDialect = "postgres"): string {
  const index = indexVariables(variables);
  return stripOptionalBlocks(sql, index, dialect === "mongo").replace(
    /\$\{(\w+)(?:\.(from|to))?\}/g,
    (match, name: string, part: "from" | "to" | undefined) => {
      const v = index.get(name);
      if (!v) return match;
      if (v.type === "daterange") {
        const range = resolveTimeRange(v);
        return escapeSqlString(part === "to" ? rangeUpperBound(range.to) : rangeLowerBound(range.from), dialect);
      }
      if (v.type === "multiselect") return sqlList(v.values, dialect);
      if (isEmptyVariable(v)) return dialect === "mongo" ? "null" : "NULL";
      if (v.type === "number") return numberLiteral(v.value) ?? "NULL";
      return escapeSqlString(v.value, dialect);
    },
  );
}

export type VariableValue = string | string[] | TimeRange;

export type VariableValues = Record<string, VariableValue>;

export function variableValues(variables: DashboardVariable[]): VariableValues {
  return Object.fromEntries(
    variables.map((v): [string, VariableValue] => {
      if (v.type === "daterange") return [v.name, { from: v.from, to: v.to }];
      if (v.type === "multiselect") return [v.name, v.values];
      return [v.name, v.value];
    }),
  );
}

export function withVariableValues(definitions: DashboardVariable[], values: VariableValues): DashboardVariable[] {
  return definitions.map((def): DashboardVariable => {
    const value = values[def.name];
    if (value === undefined) return def;
    if (def.type === "daterange")
      return typeof value === "object" && !Array.isArray(value) ? { ...def, from: value.from, to: value.to } : def;
    if (def.type === "multiselect") return Array.isArray(value) ? { ...def, values: value } : def;
    return typeof value === "string" ? { ...def, value } : def;
  });
}

function sqlList(values: string[], dialect: QueryDialect): string {
  if (dialect === "mongo") return values.length === 0 ? "null" : values.map((value) => JSON.stringify(value)).join(", ");
  if (values.length === 0) return "NULL";
  return values.map((value) => `'${escapeSqlString(value, dialect)}'`).join(", ");
}

function rangeLowerBound(value: string): string {
  return isDateOnly(value) ? dayStart(value) : value;
}

function rangeUpperBound(value: string): string {
  return isDateOnly(value) ? dayEnd(value) : value;
}

const VAR_PREFIX = "var-";

function daterangeParamKeys(name: string): DateRangeParamKeys {
  return { fromKey: `${VAR_PREFIX}${name}-from`, toKey: `${VAR_PREFIX}${name}-to` };
}

function withDaterangeParams(
  v: Extract<DashboardVariable, { type: "daterange" }>,
  params: URLSearchParams,
): Extract<DashboardVariable, { type: "daterange" }> {
  const { fromKey, toKey } = daterangeParamKeys(v.name);
  if (!params.has(fromKey) && !params.has(toKey)) return v;
  return { ...v, from: params.get(fromKey) ?? v.from, to: params.get(toKey) ?? v.to };
}

export function applySearchParamsToVariables(variables: DashboardVariable[], params: URLSearchParams): DashboardVariable[] {
  return variables.map((v) => {
    if (v.type === "daterange") return withDaterangeParams(v, params);
    const key = `${VAR_PREFIX}${v.name}`;
    if (!params.has(key)) return v;
    if (v.type === "multiselect") return { ...v, values: params.getAll(key).filter(Boolean) };
    return { ...v, value: params.get(key) ?? "" };
  });
}

export function withVariablesInSearchParams(
  base: URLSearchParams,
  variables: DashboardVariable[],
  defaults: DashboardVariable[],
): URLSearchParams {
  const params = new URLSearchParams(base);
  for (const key of [...params.keys()]) {
    if (key.startsWith(VAR_PREFIX)) params.delete(key);
  }
  const defaultsByName = new Map(defaults.map((d) => [d.name, d]));
  for (const v of variables) {
    if (v.type === "daterange") {
      const { fromKey, toKey } = daterangeParamKeys(v.name);
      params.delete(fromKey);
      params.delete(toKey);
      if (sameVariableValue(v, defaultsByName.get(v.name))) continue;
      if (v.from) params.set(fromKey, v.from);
      if (v.to) params.set(toKey, v.to);
      continue;
    }
    if (sameVariableValue(v, defaultsByName.get(v.name))) continue;
    const key = `${VAR_PREFIX}${v.name}`;
    if (v.type === "multiselect") {
      if (v.values.length === 0) params.set(key, "");
      for (const value of v.values) params.append(key, value);
    } else {
      params.set(key, v.value);
    }
  }
  return params;
}
