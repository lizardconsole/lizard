import { format, subDays } from "date-fns";
import type { DashboardVariable } from "@/lib/types";
import { dayEnd, dayStart, isDateOnly } from "@/lib/day-bounds";
import { findPreset, resolvePreset } from "@/lib/date-presets";

export const DATETIME_VARIABLE_NAME = "datetime";
export const DATETIME_VARIABLE_LABEL = "Date range";

export const DEFAULT_AUTOCOMPLETE_LIMIT = 20;
export const PREVIEW_ROW_LIMIT = 50;

export function defaultDatetimeVariable(preset?: string): Extract<DashboardVariable, { type: "daterange" }> {
  const now = new Date();
  const chosen = findPreset(preset);
  const range = chosen
    ? resolvePreset(chosen, now)
    : { from: format(subDays(now, 7), "yyyy-MM-dd"), to: format(now, "yyyy-MM-dd") };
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

export function withDatetimeInSearchParams(
  base: URLSearchParams,
  dt: Extract<DashboardVariable, { type: "daterange" }>,
): URLSearchParams {
  const params = new URLSearchParams(base);
  if (dt.from) params.set("from", dt.from);
  else params.delete("from");
  if (dt.to) params.set("to", dt.to);
  else params.delete("to");
  return params;
}

// Substitutes ${name} in panel SQL with the variable's current value (${name.from}/${name.to}
// for a date range) — Grafana's own templating syntax, so panel SQL reads the same way a
// Grafana user would already expect. Unknown tokens are left untouched rather than blanked, so
// a typo in the SQL surfaces as a SQL error instead of a silently empty predicate.
/**
 * Does `sql` reference `${name}` (or `${name.from}` / `${name.to}`)?
 *
 * Lets a page show a variable's control only when something actually uses it.
 * That matters most for the built-in date range: pages are now generic — most
 * are a saved result with no time dimension at all — so a range picker pinned
 * to every page toolbar is a control that does nothing on the majority of them.
 */
export function referencesVariable(sql: string, name: string): boolean {
  return new RegExp(`\\$\\{${name}(?:\\.(?:from|to))?\\}`).test(sql);
}

// "Nothing selected" — an unset text box, an empty multi-selection, or All,
// which means "don't filter" rather than "filter by every value".
function isEmptyVariable(v: DashboardVariable): boolean {
  if (v.type === "daterange") return !v.from && !v.to;
  if (v.type === "select" && v.multi) return selectedValues(v).length === 0 || v.values?.includes(ALL_VALUE) === true;
  return !v.value || v.value === ALL_VALUE;
}

// The sentinel an "All" entry carries. Never reaches SQL: a block referencing
// it is dropped, and bare usage falls back to NULL.
export const ALL_VALUE = "$__all";

const BLOCK_OPEN = "[[";
const BLOCK_CLOSE = "]]";

function stripOptionalBlocks(sql: string, variables: DashboardVariable[]): string {
  let out = "";
  let i = 0;

  while (i < sql.length) {
    const skipped = skipNonCode(sql, i);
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

    const end = findBlockEnd(sql, i + BLOCK_OPEN.length);
    if (end === -1) {
      // Unclosed — leave it as written rather than swallowing the rest.
      out += sql.slice(i);
      break;
    }

    const body = sql.slice(i + BLOCK_OPEN.length, end);
    out += resolveBlock(body, variables);
    i = end + BLOCK_CLOSE.length;
  }

  return out;
}

// A block is only conditional if it names a variable. Brackets that don't are
// left exactly as written — stripping them would rewrite SQL nobody marked.
function resolveBlock(body: string, variables: DashboardVariable[]): string {
  const referenced = [...body.matchAll(/\$\{(\w+)(?:\.(?:from|to))?\}/g)].map((m) => m[1]);
  if (referenced.length === 0) return `${BLOCK_OPEN}${body}${BLOCK_CLOSE}`;

  const anyEmpty = referenced.some((name) => {
    const v = variables.find((x) => x.name === name);
    return !v || isEmptyVariable(v);
  });
  return anyEmpty ? "" : body;
}

function findBlockEnd(sql: string, from: number): number {
  let i = from;
  while (i < sql.length) {
    const skipped = skipNonCode(sql, i);
    if (skipped > i) {
      i = skipped;
      continue;
    }
    if (sql.startsWith(BLOCK_CLOSE, i)) return i;
    i += 1;
  }
  return -1;
}

// Index just past a string literal or comment starting at `i`, or `i` itself
// when that isn't what starts there.
function skipNonCode(sql: string, i: number): number {
  const ch = sql[i];

  if (ch === "'" || ch === '"') {
    let j = i + 1;
    while (j < sql.length) {
      // Doubled quote is an escaped one, not the end.
      if (sql[j] === ch && sql[j + 1] === ch) j += 2;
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

export function autocompleteSuggestSql(sql: string, q: string): string {
  return substituteVariables(sql, [{ name: "q", label: "Search", type: "text", value: q }]);
}

// Two tokens never appear in a dashboard's own DashboardVariable[] — ${q}
// (autocomplete's own search box, only ever injected via autocompleteSuggestSql
// above) and ${datetime.from}/${datetime.to} (the page-level date range, driven
// by dashboard.options.showDatetime rather than a saved variable) — so SQL
// under AI validation that references either would otherwise hit an
// unsubstituted literal token and fail for a reason that isn't a real bug.
// Appended after the real variables, so a real variable actually named "q" or
// "datetime" still wins (Array.prototype.find takes the first match).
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

// A user can clear these at any time regardless of any flag — a free-text
// box, a single-select (the picker can start unset), an autocomplete's
// search/selection box. Not multi-select: an empty multi already substitutes
// safely via `IN (NULL)` (see sqlList). Not daterange: once
// options.showDatetime is on there's no "unset" state in the picker.
function isClearable(v: DashboardVariable): boolean {
  if (v.type === "text") return true;
  if (v.type === "select") return !v.multi;
  return v.type === "autocomplete";
}

// The counterpart probe to withAiValidationProbes above: every clearable
// variable forced empty, plus an empty ${q}. SQL that references one of these
// bare (not wrapped in [[ ... ]]) substitutes the literal text "NULL" instead
// of dropping the clause — this is how that authoring mistake gets caught
// even though the "everything filled in" probe above passes clean.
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

export function substituteVariables(sql: string, variables: DashboardVariable[]): string {
  return stripOptionalBlocks(sql, variables).replace(
    /\$\{(\w+)(?:\.(from|to))?\}/g,
    (match, name: string, part: "from" | "to" | undefined) => {
      const v = variables.find((x) => x.name === name);
      if (!v) return match;
      if (v.type === "daterange") return part === "to" ? rangeUpperBound(v.to) : rangeLowerBound(v.from);
      if (v.type === "select" && v.multi) return sqlList(selectedValues(v).filter((x) => x !== ALL_VALUE));
      // Bare usage of an empty/All variable still has to leave valid SQL. NULL
      // matches nothing, which is visibly wrong and points at the fix: wrap the
      // clause in [[ ]] so it drops out instead.
      if (isEmptyVariable(v)) return "NULL";
      return v.value;
    },
  );
}

// What a select variable currently has selected, whichever mode it is in, so
// callers never have to know which field holds it.
export function selectedValues(v: Extract<DashboardVariable, { type: "select" }>): string[] {
  if (!v.multi) return v.value ? [v.value] : [];
  return v.values ?? [];
}

// The inverse. Single-select keeps only the last pick, so toggling `multi` off
// in settings can't leave a stale list behind driving the SQL.
export function withSelection(
  v: Extract<DashboardVariable, { type: "select" }>,
  next: string[],
): Extract<DashboardVariable, { type: "select" }> {
  if (!v.multi) return { ...v, value: next[next.length - 1] ?? "", values: [] };
  return { ...v, values: next, value: next[0] ?? "" };
}

// A multi-select reaches SQL as a ready-to-use list: `IN (${status})`. It has
// to arrive quoted, because the panel can't wrap each element itself the way it
// wraps a single value ('${status}'). Quotes inside a value are doubled — the
// values come from data, not from whoever wrote the panel.
//
// An empty selection becomes NULL rather than nothing at all: `IN ()` is a
// syntax error in Postgres and MySQL, while `IN (NULL)` is valid and matches no
// rows, which is what "nothing selected" should show.
function sqlList(values: string[]): string {
  if (values.length === 0) return "NULL";
  return values.map((value) => `'${value.replace(/'/g, "''")}'`).join(", ");
}

// A range bound with no time means a whole day, and the picker stores it that
// way — bare, so the trigger label and the URL stay free of a time nobody
// chose. SQL is where that has to become concrete: a panel writing
// `created_at BETWEEN '${datetime.from}' AND '${datetime.to}'` would otherwise
// compare against midnight on both ends and silently drop everything after
// 00:00:00 on the closing day.
//
// So what reaches SQL always carries a time: the day's first instant for the
// lower bound, its last for the upper. Closed rather than half-open because
// the panel owns the comparison operator — it's usually BETWEEN, and there's
// no way from here to rewrite it into `< next day`.
function rangeLowerBound(value: string): string {
  return isDateOnly(value) ? dayStart(value) : value;
}

function rangeUpperBound(value: string): string {
  return isDateOnly(value) ? dayEnd(value) : value;
}

// User-managed variables (text/select — never daterange, see above) live in
// the URL under Grafana's own `var-<name>` prefix, distinct from the datetime
// range's plain from/to params — current filter state is bookmarkable/
// shareable/back-button-navigable rather than living only in React state
// that resets on refresh. Matching Grafana's convention (rather than
// something bespoke) means a query string built for one is legible/portable
// to someone used to the other.
const VAR_PREFIX = "var-";

// Overlays URL param values onto the dashboard's saved variable defaults —
// called once per dashboard load so a shared/bookmarked link reproduces the
// same filter state, not just the defaults.
export function applySearchParamsToVariables(
  variables: DashboardVariable[],
  params: URLSearchParams,
): DashboardVariable[] {
  return variables.map((v) => {
    if (v.type === "daterange") return v;
    const key = `${VAR_PREFIX}${v.name}`;
    if (!params.has(key)) return v;
    // Repeated keys (?var-status=open&var-status=paid), not a delimiter — a
    // value containing the delimiter would otherwise split into two selections.
    if (v.type === "select" && v.multi) return withSelection(v, params.getAll(key));
    return { ...v, value: params.get(key) ?? "" };
  });
}

// Rewrites every var-* entry in `base` to match `variables`' current
// values, leaving unrelated params (e.g. ?edit=1, ?from=/?to=) untouched.
export function withVariablesInSearchParams(base: URLSearchParams, variables: DashboardVariable[]): URLSearchParams {
  const params = new URLSearchParams(base);
  for (const key of [...params.keys()]) {
    if (key.startsWith(VAR_PREFIX)) params.delete(key);
  }
  for (const v of variables) {
    if (v.type === "daterange") continue;
    const key = `${VAR_PREFIX}${v.name}`;
    if (v.type === "select" && v.multi) {
      for (const value of selectedValues(v)) params.append(key, value);
    } else if (v.value) {
      params.set(key, v.value);
    }
  }
  return params;
}
