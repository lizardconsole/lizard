import { format, subDays } from "date-fns";
import type { DashboardVariable } from "@/lib/types";
import { dayEnd, dayStart, isDateOnly } from "@/lib/day-bounds";

// A date range is a single dashboard-wide concept (Grafana's built-in time
// picker) — unlike text/select, it's not a user-managed variable at all.
// It's not stored in Dashboard.variables and never appears in Settings >
// Variables; it's just always present in the header, on every dashboard,
// starting from this fixed default each time the page loads.
export const DATETIME_VARIABLE_NAME = "datetime";
export const DATETIME_VARIABLE_LABEL = "Date range";

// Never actually "unset" — a panel referencing ${datetime.from}/${datetime.to}
// would otherwise substitute empty strings into its SQL and fail immediately
// on first load, before anyone has touched the picker. Defaulting to a real
// range (last 7 days) mirrors Grafana, which always has some time range
// selected and never lets you clear it to nothing.
//
// Time is part of the range, but never a field anyone has to fill: the picker
// shows an hour/minute input beside each date and treats a blank one as the
// day's edge (00:00 opening, 23:59 closing — see DateRangeField's apply()).
// So a whole-day range costs two clicks, and an hour-precise one is available
// without a mode switch. Format is "yyyy-MM-dd HH:mm" throughout, matching
// the picker's preset buttons in variable-controls.tsx.
export function defaultDatetimeVariable(): Extract<DashboardVariable, { type: "daterange" }> {
  const now = new Date();
  return {
    name: DATETIME_VARIABLE_NAME,
    label: DATETIME_VARIABLE_LABEL,
    type: "daterange",
    from: format(subDays(now, 7), "yyyy-MM-dd HH:mm"),
    to: format(now, "yyyy-MM-dd HH:mm"),
    includeTime: true,
  };
}

// The datetime range gets its own plain ?from=&to= params — no ~ prefix and
// no ties to the ~<name> variable scheme below, since it isn't a variable.
// An empty (but present) `from`/`to` param — e.g. a manually-edited
// `?from=&to=` URL — is treated the same as an absent one (falls back to
// `dt`'s default range) rather than accepted as a literal empty value, so
// the broken "unset" state can't be forced back in via the URL either.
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

export function substituteVariables(sql: string, variables: DashboardVariable[]): string {
  return sql.replace(/\$\{(\w+)(?:\.(from|to))?\}/g, (match, name: string, part: "from" | "to" | undefined) => {
    const v = variables.find((x) => x.name === name);
    if (!v) return match;
    if (v.type === "daterange") return part === "to" ? rangeUpperBound(v.to) : rangeLowerBound(v.from);
    return v.value;
  });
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
    const value = params.get(`${VAR_PREFIX}${v.name}`);
    return value === null ? v : { ...v, value };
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
    if (v.type !== "daterange" && v.value) params.set(`${VAR_PREFIX}${v.name}`, v.value);
  }
  return params;
}
