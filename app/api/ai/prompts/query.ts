// Rules for the query-planning agent's submit_plan/submit_chart_plan tools —
// how to pick a target/dialect, when joins are safe, and formatting
// conventions. Split from the shared systemPrompt() wrapper (./system.ts)
// since these are specific to what planQuery/planChart ask the model for.
//
// Style note: written tersely on purpose — this is model input, not prose
// for a human to read. Drop linking verbs (is/are/am) and articles where
// the meaning survives without them; every extra word is extra tokens on
// every step of the tool loop.
import type { ForcedConnection } from "../agent";

// autoDetectRelations is a user opt-in (off by default — see the Ask AI
// scope row's "Guess relations" switch). Off: the model is told to only
// join tables with a real FK or declared VIRTUAL FK, full stop. On: the
// model is free to guess relations based on naming conventions, but must
// verify join hypotheses using the test_relation tool before submitting.
function joinRule(autoDetectRelations: boolean): string {
  if (autoDetectRelations) return "- Joins: verify guessed relations using test_relation.";
  return "- Joins: real FK or declared VIRTUAL FK only (fk→ tags / get_relations) — never match on column names alone. No relation → single table, or note in explanation.";
}

function sharedRules(autoDetectRelations: boolean, includeExplanation = true): string {
  return [
    joinRule(autoDetectRelations),
    "- Enum values: exact match, as listed.",
    "- Top-N questions: explicit LIMIT. Keep result sets small, aggregate where sensible.",
    includeExplanation && "- explanation: 1-2 plain sentences — what the query does, which services touched.",
  ]
    .filter(Boolean)
    .join("\n");
}

// When the UI scope has already pinned this to one connection there's
// nothing left to decide — skip explaining the target/dialect bifurcation
// and the (now-impossible, for non-mongo connections) federated case.
export function sqlRules(
  forced: ForcedConnection | null,
  autoDetectRelations = false,
  includeExplanation = true,
): string {
  if (forced) {
    // Postgres schema.table is the obvious default — not worth a rule. MySQL
    // and DuckDB aren't: a model left to guess might over-qualify MySQL with
    // a db prefix (also valid MySQL), and Lizard's connection.schema.table
    // federated-attach convention has no natural default to fall back on.
    const tableRef =
      forced.dialect === "mysql"
        ? "table only, no schema/db prefix"
        : forced.dialect === "duckdb"
          ? "connection.schema.table (no native dialect — via federated engine)"
          : null;
    return `- Scoped to one connection: target="${forced.target}", dialect="${forced.dialect}", connections=["${forced.name}"].${tableRef ? ` Table refs: ${tableRef}.` : ""}
${sharedRules(autoDetectRelations, includeExplanation)}`;
  }
  return `- target: "single" (1 connection — dialect=that engine; postgres tables as schema.table, mysql as table only, no schema/db prefix) or "federated" (>1 connection — dialect="duckdb"; every table as connection.schema.table, mysql db maps to a same-named schema).
- DuckDB ≈ Postgres — date_trunc/intervals/joins/CTEs all work; prefer ANSI SQL valid in both.
- Cross-connection joins: no real FKs — use VIRTUAL FK hints / get_relations for join columns.
${sharedRules(autoDetectRelations, includeExplanation)}`;
}

// Minimal hint rules for planQuery — only what's needed to fill chartTypeHints/xField/yFields.
export const QUERY_CHART_HINT_RULES = `- stat: single aggregate — one row, one value; chartTypeHints=["stat"], yFields=[that column].
- xField/yFields: output columns of the SQL only.`;

export const CHART_RULES = `- stat: single aggregate (COUNT/SUM/AVG/etc.) — one row, one value; chartType="stat", yFields=[that column].
- xField/yFields: output columns of the SQL only.
- pie only ≤8 categories. seriesField: categorical column to split by.
- Aggregate to a sensible grain (e.g. monthly), ORDER BY x.`;

export const DASHBOARD_RULES = `${CHART_RULES}
- Size: w2-12 (grid cols), h=40px rows. stat/gauge w2-4 h3-4; line/bar/pie/donut/heatmap w4-8 h6-8; table w6-12 h6-10.
- Same filter value across panels (status/date/region): one shared variable, not hardcoded per panel — \${var_name} in each SQL.
- Variable type: "text" free value. "select": staticOptions for an exactly-known fixed vocabulary (e.g. real enum), source (query, e.g. SELECT DISTINCT) for a small/bounded column value set. "autocomplete" (source required): large/unbounded values (names/emails/ids) to search, not pick from a list.
- source.valueField/labelField must be exact output column names of source.sql (alias with AS if the raw column/expression name differs) — a mismatch means the dropdown can't read its own options.
- Autocomplete source SQL: filter on \${q} wrapped in [[ ... ]] — e.g. [[WHERE name ILIKE '%\${q}%']] — never \${q} bare, so it's a no-op before any search text is typed.
- Quoting: non-multi substitutes bare (quote yourself: col = '\${var_name}'); multi=true substitutes pre-quoted comma list (no quotes: col IN (\${var_name})).
- A text/non-multi-select/autocomplete filter the user can clear: wrap that clause in [[ ... ]] too — unset otherwise substitutes as the literal text "NULL", not "no filter".
- name: short, describes the dashboard as a whole.`;

export const NO_DATE_RANGE_RULE =
  "\nUser turned the date range filter OFF: set wantsDateRange=false and never emit '${datetime.from}'/'${datetime.to}' or any other date-range variable. Write fixed date predicates inline (e.g. expense_date >= CURRENT_DATE - INTERVAL '30 days') when a panel needs a time window.";

export const DATE_RANGE_RULE =
  "\nUser turned on the date range filter: set wantsDateRange=true. Use '${datetime.from}'/'${datetime.to}' (never a custom date variable) in every panel a date filter makes sense for — ALWAYS quoted, no exceptions: col BETWEEN '${datetime.from}' AND '${datetime.to}'. Substitutes as a full datetime, e.g. 2023-10-10 12:00:00 — never bare-date only.";
