import { format, subDays } from "date-fns";
import type {
  DashboardVariable,
  DateRangeVariable,
  DateVariable,
  QueryDialect,
  QueryResult,
  SQLDialect,
  VariableOption,
  VariableState,
} from "@/lib/types";
import { CrudError } from "@/lib/errors";
import { template, templateVariables, TemplateVariableError, type TemplateData } from "@/lib/template";
import { ident, quote } from "@/lib/database/query";
import {
  DEFAULT_RANGE,
  intervalUnit,
  parseDate,
  rangeDates,
  rangeLowerBound,
  rangeUpperBound,
  resolveMoment,
  resolveTimeRange,
  toTimeRange,
  withoutTime,
  type DatetimeDefault,
  type TimeRange,
} from "@/lib/date";

export const DATETIME_VARIABLE_NAME = "datetime";
export const DATETIME_VARIABLE_LABEL = "Date range";
export const BUILT_IN_PREFIX = "_";
export const FROM_VARIABLE_NAME = `${BUILT_IN_PREFIX}from`;
export const TO_VARIABLE_NAME = `${BUILT_IN_PREFIX}to`;
export const SEARCH_VARIABLE_NAME = "q";
export const BUILT_IN_SEARCH_VARIABLE_NAME = `${BUILT_IN_PREFIX}q`;
export const NOW_VARIABLE_NAME = `${BUILT_IN_PREFIX}now`;
export const INTERVAL_VARIABLE_NAME = `${BUILT_IN_PREFIX}interval`;

const BUILT_IN_SOURCES: Record<string, string> = {
  [FROM_VARIABLE_NAME]: DATETIME_VARIABLE_NAME,
  [TO_VARIABLE_NAME]: DATETIME_VARIABLE_NAME,
  [INTERVAL_VARIABLE_NAME]: DATETIME_VARIABLE_NAME,
  [BUILT_IN_SEARCH_VARIABLE_NAME]: SEARCH_VARIABLE_NAME,
};

export const DEFAULT_AUTOCOMPLETE_LIMIT = 20;
export const PREVIEW_ROW_LIMIT = 50;

interface DateRangeParamKeys {
  fromKey: string;
  toKey: string;
}

export function defaultDatetimeVariable(stored?: DatetimeDefault | null): DateRangeVariable {
  const range = toTimeRange(stored ?? DEFAULT_RANGE);
  return {
    name: DATETIME_VARIABLE_NAME,
    label: DATETIME_VARIABLE_LABEL,
    type: "datetimerange",
    ...range,
  };
}

export function applySearchParamsToDatetime(dt: DateRangeVariable, params: URLSearchParams): DateRangeVariable {
  return { ...dt, from: params.get("from") || dt.from, to: params.get("to") || dt.to };
}

export function sameVariableValue(a: VariableState, b: VariableState | undefined): boolean {
  if (!b || a.type !== b.type) return false;
  if (isDateRange(a) && isDateRange(b)) return a.from === b.from && a.to === b.to;
  if (a.type === "multiselect" && b.type === "multiselect") {
    return a.values.length === b.values.length && a.values.every((value, i) => value === b.values[i]);
  }
  if ("value" in a && "value" in b) return a.value === b.value;
  return false;
}

export function withDatetimeInSearchParams(base: URLSearchParams, dt: DateRangeVariable, defaultDt: DateRangeVariable): URLSearchParams {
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
  return referencedVariableNames(sql).includes(name);
}

export type SelectVariable = Extract<DashboardVariable, { type: "select" }>;
export type MultiselectVariable = Extract<DashboardVariable, { type: "multiselect" }>;
export type AutocompleteVariable = Extract<DashboardVariable, { type: "autocomplete" }>;

export function isDate(v: VariableState): v is DateVariable {
  return v.type === "date" || v.type === "datetime";
}

export function isDateRange(v: VariableState): v is DateRangeVariable {
  return v.type === "daterange" || v.type === "datetimerange";
}

export function hasOptionList(v: DashboardVariable): v is SelectVariable | MultiselectVariable {
  return v.type === "select" || v.type === "multiselect";
}

export function variableSourceSQL(v: DashboardVariable): string | null {
  if (v.type === "autocomplete") return v.sql;
  if (hasOptionList(v) && v.source.kind === "query") return v.source.sql;
  return null;
}

export function usedVariables(sql: string, variables: DashboardVariable[]): DashboardVariable[] {
  const names = new Set(referencedVariableNames(sql));
  return variables.filter((v) => names.has(v.name));
}

export function optionParents(variable: DashboardVariable, variables: DashboardVariable[]): DashboardVariable[] {
  const sql = variableSourceSQL(variable);
  if (!sql) return [];
  return usedVariables(
    sql,
    variables.filter((v) => v.name !== variable.name),
  );
}

export function variableDependencies(v: VariableState): string[] {
  if ("dependsOn" in v) return v.dependsOn;
  const sql = variableSourceSQL(v);
  return sql ? referencedVariableNames(sql) : [];
}

export function dependentVariableNames(name: string, variables: VariableState[]): Set<string> {
  const dependents = new Set<string>();
  const queue = [name];
  while (queue.length > 0) {
    const parent = queue.pop()!;
    for (const v of variables) {
      if (v.name !== name && !dependents.has(v.name) && variableDependencies(v).includes(parent)) {
        dependents.add(v.name);
        queue.push(v.name);
      }
    }
  }
  return dependents;
}

export const LOOKUP_VARIABLE_NAME = "value";

export const RESERVED_VARIABLE_NAMES = new Set([
  DATETIME_VARIABLE_NAME,
  SEARCH_VARIABLE_NAME,
  LOOKUP_VARIABLE_NAME,
  "empty",
  "blank",
  "nil",
  "null",
  "true",
  "false",
]);

export function variablesProblem(variables: DashboardVariable[]): string | null {
  const seen = new Set<string>();
  for (const v of variables) {
    if (RESERVED_VARIABLE_NAMES.has(v.name)) return `“${v.name}” is a built-in variable name; pick another.`;
    if (seen.has(v.name)) return `Two variables are named “${v.name}”.`;
    seen.add(v.name);
    if (hasOptionList(v) && v.source.kind === "static" && v.source.options.some((o) => o.value === "")) {
      return `“${v.label || v.name}” has an option with no value. Every option needs a value; clearing the filter already means "no filter".`;
    }
    const sql = variableSourceSQL(v);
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

export function clearedVariable<T extends VariableState>(v: T): T {
  if (isDateRange(v)) return v;
  if (v.type === "multiselect") return { ...v, values: [] };
  return { ...v, value: "" };
}

export function selectFirstMessage(missing: DashboardVariable[]): string {
  return `Select ${missing.map((v) => v.label || v.name).join(", ")} first.`;
}

export class MissingVariablesError extends CrudError {
  readonly missing: DashboardVariable[];
  constructor(missing: DashboardVariable[]) {
    super(selectFirstMessage(missing));
    this.name = "MissingVariablesError";
    this.missing = missing;
  }
}

export function missingVariables(sql: string, variables: DashboardVariable[], dialect: QueryDialect = "postgres"): DashboardVariable[] {
  const data = templateData(variables);
  const missing = new Set<string>();
  for (;;) {
    try {
      template(sql, data, dialect);
      break;
    } catch (e) {
      if (!(e instanceof TemplateVariableError) || e.variable in data) break;
      missing.add(e.variable);
      data[e.variable] = false;
    }
  }
  return variables.filter((v) => missing.has(v.name));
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
    const sql = variable && variableSourceSQL(variable);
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
  const names = new Set(templateVariables(sql));
  for (const name of [...names]) {
    const source = BUILT_IN_SOURCES[name];
    if (source) names.add(source);
  }
  return [...names];
}

export function unknownVariables(sql: string, variables: DashboardVariable[]): string[] {
  const known = new Set([...variables.map((v) => v.name), ...Object.keys(templateData([defaultDatetimeVariable()]))]);
  return templateVariables(sql).filter((name) => !known.has(name));
}

export function variableConnections(v: DashboardVariable): string[] {
  if (v.type === "autocomplete") return v.connections;
  if (hasOptionList(v) && v.source.kind === "query") return v.source.connections;
  return [];
}

export function withVariableConnections(v: DashboardVariable, connections: string[]): DashboardVariable {
  if (v.type === "autocomplete") return { ...v, connections };
  if (hasOptionList(v) && v.source.kind === "query") return { ...v, source: { ...v.source, connections } };
  return v;
}

export function variableToken({ type, name }: Pick<DashboardVariable, "type" | "name">): string {
  if (type === "daterange" || type === "datetimerange") return `\${${name}.from}`;
  return `\${${name}}`;
}

function isEmptyVariable(v: DashboardVariable): boolean {
  if (isDateRange(v)) return !v.from && !v.to;
  if (v.type === "multiselect") return v.values.length === 0;
  if (v.type === "number") return numberLiteral(v.value) === null;
  return !v.value;
}

function datetimeText(v: DateRangeVariable): TimeRange {
  const range = resolveTimeRange(v);
  return { from: rangeLowerBound(range.from), to: rangeUpperBound(range.to) };
}

function scopeValue(v: DashboardVariable): unknown {
  if (isDateRange(v)) return v.name === DATETIME_VARIABLE_NAME ? datetimeText(v) : rangeDates(v);
  if (v.type === "date") return parseDate(rangeLowerBound(resolveMoment(withoutTime(v.value))));
  if (v.type === "datetime") return parseDate(rangeLowerBound(resolveMoment(v.value)));
  if (v.type === "multiselect") return v.values;
  if (v.type === "number") return Number(numberLiteral(v.value));
  return v.value;
}

function addRangeDates(data: TemplateData, v: DateRangeVariable): void {
  const { from, to } = rangeDates(v);
  if (from) data[FROM_VARIABLE_NAME] = from;
  if (to) data[TO_VARIABLE_NAME] = to;
  if (from && to) data[INTERVAL_VARIABLE_NAME] = intervalUnit(from, to);
}

function templateData(variables: DashboardVariable[]): TemplateData {
  const data: TemplateData = {};
  for (const v of variables) {
    if (v.name in data || isEmptyVariable(v)) continue;
    data[v.name] = scopeValue(v);
  }
  const datetime = variables.find((v) => v.name === DATETIME_VARIABLE_NAME);
  if (datetime && isDateRange(datetime) && !isEmptyVariable(datetime)) addRangeDates(data, datetime);
  if (SEARCH_VARIABLE_NAME in data) data[BUILT_IN_SEARCH_VARIABLE_NAME] = data[SEARCH_VARIABLE_NAME];
  data[NOW_VARIABLE_NAME] = new Date();
  return data;
}

export function autocompleteSuggestSQL(
  sql: string,
  q: string,
  dialect: QueryDialect = "postgres",
  variables: DashboardVariable[] = [],
): string {
  return substituteVariables(sql, [{ name: SEARCH_VARIABLE_NAME, label: "Search", type: "text", value: q }, ...variables], dialect);
}
export function valueLookupSQL(sql: string, value: string, dialect: QueryDialect, parents: DashboardVariable[]): string | null {
  if (!referencesVariable(sql, LOOKUP_VARIABLE_NAME)) return null;
  return autocompleteSuggestSQL(sql, "", dialect, [
    { name: LOOKUP_VARIABLE_NAME, label: "Selected value", type: "text", value },
    ...parents,
  ]);
}

function withoutTrailingSemicolons(sql: string): string {
  let out = sql.trimEnd();
  while (out.endsWith(";")) out = out.slice(0, -1).trimEnd();
  return out;
}

export function optionLookupSQL(optionsSql: string, column: string, value: string, dialect: SQLDialect): string {
  const text = dialect === "mysql" ? "CHAR" : "VARCHAR";
  return `SELECT * FROM (${withoutTrailingSemicolons(optionsSql)}) AS option_lookup WHERE CAST(${ident(column, dialect)} AS ${text}) = ${quote(value, dialect)}`;
}

export function withAiValidationProbes(variables: DashboardVariable[]): DashboardVariable[] {
  const today = new Date();
  return [
    ...variables,
    { name: SEARCH_VARIABLE_NAME, label: "Search", type: "text", value: "test" },
    {
      name: DATETIME_VARIABLE_NAME,
      label: DATETIME_VARIABLE_LABEL,
      type: "datetimerange",
      from: format(subDays(today, 7), "yyyy-MM-dd"),
      to: format(today, "yyyy-MM-dd"),
    },
  ];
}

function isClearable(v: DashboardVariable): boolean {
  return !isDateRange(v) && v.type !== "multiselect";
}

export function withEmptyValidationProbes(variables: DashboardVariable[]): DashboardVariable[] {
  const today = new Date();
  return [
    ...variables.map((v) => (isClearable(v) ? { ...v, value: "" } : v)),
    { name: SEARCH_VARIABLE_NAME, label: "Search", type: "text", value: "" },
    {
      name: DATETIME_VARIABLE_NAME,
      label: DATETIME_VARIABLE_LABEL,
      type: "datetimerange",
      from: format(subDays(today, 7), "yyyy-MM-dd"),
      to: format(today, "yyyy-MM-dd"),
    },
  ];
}

export function substituteVariables(sql: string, variables: DashboardVariable[], dialect: QueryDialect = "postgres"): string {
  try {
    return template(sql, templateData(variables), dialect);
  } catch (e) {
    if (!(e instanceof TemplateVariableError)) throw e;
    const missing = missingVariables(sql, variables, dialect);
    throw missing.length > 0 ? new MissingVariablesError(missing) : new CrudError(e.message);
  }
}

export type VariableValue = string | string[] | TimeRange;

export type VariableValues = Record<string, VariableValue>;

export function variableValues(variables: VariableState[]): VariableValues {
  const values: VariableValues = {};
  for (const v of variables) {
    if (isDateRange(v) && v.name === DATETIME_VARIABLE_NAME) {
      values[FROM_VARIABLE_NAME] = v.from;
      values[TO_VARIABLE_NAME] = v.to;
    } else if (isDateRange(v)) values[v.name] = { from: v.from, to: v.to };
    else if (v.type === "multiselect") values[v.name] = v.values;
    else values[v.name] = v.value;
  }
  return values;
}

function withDatetimeValues(datetime: DateRangeVariable, values: VariableValues): DateRangeVariable {
  const from = values[FROM_VARIABLE_NAME];
  const to = values[TO_VARIABLE_NAME];
  if (typeof from !== "string" || typeof to !== "string") return datetime;
  return { ...datetime, from, to };
}

export function withVariableValues(definitions: DashboardVariable[], values: VariableValues): DashboardVariable[] {
  return definitions.map((def): DashboardVariable => {
    if (isDateRange(def) && def.name === DATETIME_VARIABLE_NAME) return withDatetimeValues(def, values);
    const value = values[def.name];
    if (value === undefined) return def;
    if (isDateRange(def)) return typeof value === "object" && !Array.isArray(value) ? { ...def, from: value.from, to: value.to } : def;
    if (def.type === "multiselect") return Array.isArray(value) ? { ...def, values: value } : def;
    return typeof value === "string" ? { ...def, value } : def;
  });
}

const VAR_PREFIX = "var-";

function daterangeParamKeys(name: string): DateRangeParamKeys {
  return { fromKey: `${VAR_PREFIX}${name}-from`, toKey: `${VAR_PREFIX}${name}-to` };
}

function daterangeFromParams(v: DateRangeVariable, params: URLSearchParams): TimeRange {
  const { fromKey, toKey } = daterangeParamKeys(v.name);
  return { from: params.get(fromKey) ?? v.from, to: params.get(toKey) ?? v.to };
}

export function applySearchParamsToVariables<T extends VariableState>(variables: T[], params: URLSearchParams): T[] {
  return variables.map((v) => {
    if (isDateRange(v)) return { ...v, ...daterangeFromParams(v, params) };
    const key = `${VAR_PREFIX}${v.name}`;
    if (!params.has(key)) return v;
    if (v.type === "multiselect") return { ...v, values: params.getAll(key).filter(Boolean) };
    return { ...v, value: params.get(key) ?? "" };
  });
}

export function withVariablesInSearchParams(base: URLSearchParams, variables: VariableState[], defaults: VariableState[]): URLSearchParams {
  const params = new URLSearchParams(base);
  for (const key of [...params.keys()]) {
    if (key.startsWith(VAR_PREFIX)) params.delete(key);
  }
  const defaultsByName = new Map(defaults.map((d) => [d.name, d]));
  for (const v of variables) {
    if (isDateRange(v)) {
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
