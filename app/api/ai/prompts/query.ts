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

// Rules for submit_dashboard_plan — several panels plus optional shared
// variables, in one call. Each panel follows CHART_RULES; these add sizing
// (the 12-col/40px-row grid — w/h only, position is packed server-side) and
// when/how to factor a value into a shared variable instead of repeating it.
export const DASHBOARD_RULES = `${CHART_RULES}
- Sizing (w: 2-12 grid columns, h: rows of 40px): stat/gauge w2-4 h3-4; line/bar/pie/donut/heatmap w4-8 h6-8; table w6-12 h6-10.
- A value multiple panels would filter on the same way (a status, a date range, a region): propose ONE variable instead of hardcoding it per panel, reference it as \${var_name} in each panel's SQL.
- Variable type: "text" for a free-typed value. "select": staticOptions for a fixed vocabulary already known exactly (e.g. a real SQL enum type) with no need to query it; source (a query, e.g. SELECT DISTINCT) for a small/bounded known-column value set that should reflect real data. "autocomplete" (source required) for a large/unbounded value set (names, emails, ids) a user would search rather than pick from a list.
- Variable substitution quoting (different per mode — get this wrong and the SQL breaks): a non-multi variable substitutes bare — quote it yourself, e.g. col = '\${var_name}'. multi=true substitutes as an already-quoted comma list — no quotes, e.g. col IN (\${var_name}).
- Panels filtering by date: set wantsDateRange=true and use \${datetime.from}/\${datetime.to} in SQL — never invent a date-range variable.
- Before submitting, call validate_panel on each panel (with its variables' proposed values) to confirm it actually runs — unlike a single generated chart, a broken dashboard panel isn't retried automatically. On valid: false, fix the panel using error and validate again before moving on.
- name: short, describes the dashboard as a whole.`;
