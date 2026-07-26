// Rules for the query-planning agent's submit_plan/submit_chart_plan tools —
// how to pick a target/dialect, when joins are safe, and formatting
// conventions. Split from the shared systemPrompt() wrapper (./system.ts)
// since these are specific to what planQuery/planChart ask the model for.
import type { ForcedConnection } from "../agent";

// autoDetectRelations is a user opt-in (off by default — see the Ask AI
// scope row's "Guess relations" switch). Off: the model is told to only
// join tables with a real FK or declared VIRTUAL FK, full stop. On: no
// join guidance is given at all — the model uses its own judgment (naming
// conventions etc.) freely, same as it would for any other SQL question.
function joinRule(autoDetectRelations: boolean): string {
  if (autoDetectRelations) return "";
  return "- Only join tables with a real FK or declared VIRTUAL FK (check describe_table's fk→ tags / get_relations) — never join on matching column names alone. No relation found → single table, or note it in explanation.";
}

function sharedRules(autoDetectRelations: boolean): string {
  return [
    joinRule(autoDetectRelations),
    "- Enum values exact as listed.",
    "- LIMIT for top-N questions; keep results small, aggregate when sensible.",
    "- *_cents columns are integer cents → divide by 100.0 for currency.",
    "- explanation: 1-2 plain sentences — what the query does, which services it touches.",
  ]
    .filter(Boolean)
    .join("\n");
}

// When the UI scope has already pinned this to one connection there's
// nothing left to decide — skip explaining the target/dialect bifurcation
// and the (now-impossible, for non-mongo connections) federated case.
export function sqlRules(forced: ForcedConnection | null, autoDetectRelations = false): string {
  if (forced) {
    const tableRef =
      forced.dialect === "postgres"
        ? `schema.table (e.g. "public.users")`
        : forced.dialect === "mysql"
          ? `table only (e.g. "users"), no schema/db prefix`
          : `connection.schema.table (this connection has no native SQL dialect, so it always runs through the federated engine)`;
    return `- This question is scoped to one connection: target="${forced.target}", dialect="${forced.dialect}", connections=["${forced.name}"]. Table references: ${tableRef}.
${sharedRules(autoDetectRelations)}`;
  }
  return `- target="single" if all tables share one connection: dialect=that engine; postgres tables as schema.table; mysql as table only (no schema/db prefix).
- target="federated" if tables span connections: dialect="duckdb"; every table as connection.schema.table (mysql db maps to a same-named schema).
- DuckDB ≈ Postgres SQL (date_trunc, intervals, joins, CTEs). Prefer ANSI SQL valid in both.
- Cross-connection joins have no real FKs — use VIRTUAL FK hints / get_relations for join columns.
${sharedRules(autoDetectRelations)}`;
}

export const CHART_RULES = `- xField/yFields must be output columns of your SQL.
- chartType: line/area for time series, bar for categorical comparisons, pie only if ≤8 categories, stat for a single value, table otherwise.
- seriesField: optional categorical column to split into series.
- Aggregate to a sensible grain (e.g. monthly), ORDER BY x.`;
