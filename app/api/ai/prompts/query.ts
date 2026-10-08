import type { ForcedConnection } from "../agent";
import type { SystemModelMessage } from "ai";
import type { Skeleton } from "../skeleton";
import { lines } from "@/lib/str";
import { CACHE_CONTROL, HEADING } from "./system";

export function joinRule(autoDetectRelations: boolean): string {
  if (autoDetectRelations) return "- Joins: verify guessed relations using test_relation.";
  return "- Joins: real FK or declared VIRTUAL FK only (Ref lines / fk → column notes / get_relations) — never match on column names alone. No relation → single table, or note in explanation.";
}

function sharedRules(autoDetectRelations: boolean, includeExplanation = true): string {
  return lines(
    joinRule(autoDetectRelations),
    "- Enum values: exact match, as listed in enum notes.",
    "- Top-N questions: explicit LIMIT. Keep result sets small, aggregate where sensible.",
    includeExplanation && "- explanation: 1-2 plain sentences — what the query does, which services touched.",
    "- tablesUsed: list of table names touched in the query (e.g. ['orders', 'customers']).",
    "- filtersApplied: list of filter conditions applied (e.g. [\"status = 'completed'\", 'date >= 2026-01-01']).",
    "- assumptions: any business assumptions made (e.g. ['excl soft-deleted records', 'currency assumed in USD']).",
  );
}

export function sqlRules(forced: ForcedConnection | null, autoDetectRelations = false, includeExplanation = true): string {
  if (forced) {
    const tableRef =
      forced.dialect === "mysql"
        ? "table only, no schema/db prefix"
        : forced.dialect === "postgres"
          ? "schema.table (e.g. public.tablename — always qualify with the schema name)"
          : forced.dialect === "duckdb"
            ? "connection.schema.table (no native dialect — via federated engine)"
            : "schema.table";
    return lines(
      `- Scoped to one connection: target="${forced.target}", dialect="${forced.dialect}", connections=["${forced.name}"].${tableRef ? ` Table refs: ${tableRef}.` : ""}`,
      sharedRules(autoDetectRelations, includeExplanation),
    );
  }
  return lines(
    `- target: "single" (1 connection — dialect=that engine; postgres tables as schema.table, mysql as table only, no schema/db prefix) or "federated" (>1 connection — dialect="duckdb"; every table as connection.schema.table, mysql db maps to a same-named schema).`,
    `- DuckDB ≈ Postgres — date_trunc/intervals/joins/CTEs all work; prefer ANSI SQL valid in both.`,
    `- Cross-connection joins: no real FKs — use VIRTUAL FK hints / get_relations for join columns.`,
    sharedRules(autoDetectRelations, includeExplanation),
  );
}

export interface FixAgentPromptArgs {
  skeleton: Skeleton;
  forced: ForcedConnection | null;
  autoDetectRelations?: boolean;
  maxSteps?: number;
}

export function fixAgentSystemPrompt(argsOrAutoDetect: FixAgentPromptArgs | boolean): string {
  if (typeof argsOrAutoDetect === "boolean") {
    return lines(
      "Fix broken dashboard queries — each one below failed with a real execution error. ${var} tokens are substituted before running — leave them unless they're the bug. SELECT only, one statement, no comments/semicolons. Some items list requiredColumns — the query's output must include exactly those column names (alias with AS if needed); a query that runs but is missing one is still broken. If the fix is clear from schema, call submit_fixes immediately in turn 1.",
      joinRule(argsOrAutoDetect),
    );
  }

  const { skeleton, forced, autoDetectRelations = false, maxSteps = 4 } = argsOrAutoDetect;

  const guidance = skeleton.truncated
    ? "Listing INCOMPLETE — cut off, more tables not shown. Never treat absent tables as nonexistent. Use search_table_or_column first, then describe_table."
    : skeleton.detail === "dbml" || skeleton.detail === "columns"
      ? "Schema above is complete for relevant tables. If the error and fix (column name typos, table names, join keys, type casts, dialect syntax) are clear from the schema and failing query, call submit_fixes IMMEDIATELY in turn 1 without making any exploratory tool calls."
      : "If table structure and column names are clear from the schema, call submit_fixes immediately in turn 1. Only use exploration tools if column names or literal values are ambiguous.";

  const body = skeleton.detail === "dbml" ? `\`\`\`dbml\n${skeleton.text}\n\`\`\`` : skeleton.text;

  return lines(
    "Lizard SQL Fix Agent.",
    "",
    "Fix broken queries — each item below failed with a real execution error.",
    "- ${var} tokens are substituted before running — leave them untouched unless they are the bug.",
    "- SELECT only, one statement, no comments, no semicolons.",
    "- Some items list requiredColumns — the query's output must include exactly those column names (alias with AS if needed); a query that runs but is missing one is still broken.",
    "- Keep existing target/connections/dialect unless multi-connection federated is needed.",
    "",
    skeleton.truncated ? "Schema (PARTIAL listing of table names — not all tables shown):" : HEADING[skeleton.detail],
    "",
    body,
    "",
    guidance,
    `Budget: ${maxSteps} turns max before calling submit_fixes.`,
    "",
    "RULES (strict):",
    sqlRules(forced, autoDetectRelations, false),
  );
}

export function fixAgentSystemMessages(args: FixAgentPromptArgs): SystemModelMessage[] {
  return [
    {
      role: "system",
      content: fixAgentSystemPrompt(args),
      providerOptions: { anthropic: { cacheControl: CACHE_CONTROL } },
    },
  ];
}

export const QUERY_CHART_HINT_RULES = `- stat: single aggregate — one row, one value; chartTypeHints=["stat"], yFields=[that column].
- xField/yFields: output columns of the SQL only.`;

export const CHART_RULES = `- stat: single aggregate (COUNT/SUM/AVG/etc.) — one row, one value; chartType="stat", yFields=[that column].
- xField/yFields: output columns of the SQL only.
- pie only ≤8 categories. seriesField: categorical column to split by.
- Aggregate to a sensible grain (e.g. monthly), ORDER BY x.`;

export const DASHBOARD_RULES = `${CHART_RULES}
- Size: w2-12 (grid cols), h=40px rows. stat w2-4 h3-4; line/area/bar/pie w4-8 h6-8; table w6-12 h6-10.
- Same filter value across panels (status/date/region): one shared variable, not hardcoded per panel — \${var_name} in each SQL.
- Variable type: "text" free value. "select": staticOptions for an exactly-known fixed vocabulary (e.g. real enum), source (query, e.g. SELECT DISTINCT) for a small/bounded column value set. "autocomplete" (source required): large/unbounded values (names/emails/ids) to search, not pick from a list.
- source.valueField/labelField must be exact output column names of source.sql (alias with AS if the raw column/expression name differs) — a mismatch means the dropdown can't read its own options.
- Autocomplete source SQL: filter on \${q} wrapped in [[ ... ]] — e.g. [[WHERE name ILIKE '%\${q}%']] — never \${q} bare, so it's a no-op before any search text is typed.
- Quoting: non-multi substitutes bare (quote yourself: col = '\${var_name}'); multi=true substitutes pre-quoted comma list (no quotes: col IN (\${var_name})).
- A text/non-multi-select/autocomplete filter the user can clear: wrap that clause in [[ ... ]] too — unset otherwise substitutes as the literal text "NULL", not "no filter".
- name: short, describes the dashboard as a whole.`;

export const NO_DATE_RANGE_RULE =
  "\nUser turned the date range filter OFF: never emit '${datetime.from}'/'${datetime.to}' or any other date-range variable. Write fixed date predicates inline (e.g. expense_date >= CURRENT_DATE - INTERVAL '30 days') when a panel needs a time window.";

export const DATE_RANGE_RULE = `
User turned on the date range filter. Use '\${datetime.from}'/'\${datetime.to}' (never a custom date variable) in every panel a date filter makes sense for — ALWAYS quoted, no exceptions: col BETWEEN '\${datetime.from}' AND '\${datetime.to}'. Substitutes as a full datetime, e.g. 2023-10-10 12:00:00 — never bare-date only.
Also set the range the dashboard opens on, as datetime={value,unit}:
- A rolling window back from now: unit = minutes, hours, days, weeks, months or years, with an integer value — e.g. {value:30,unit:"days"} or {value:6,unit:"hours"}.
- A calendar-anchored range: unit = today, this_year or last_year, value=null. Use these only when the dashboard is genuinely about a calendar period (year-to-date revenue, today's operations), since they re-anchor rather than staying a fixed length.
Size a rolling window to how often the data actually arrives, judging from the rows you previewed: daily/weekly business records (orders, invoices, signups, tickets) want days or weeks; high-frequency telemetry (events, page views, logs, metrics) wants hours; slow-moving or seasonal data wants months. Never open orders-style data on a minutes or hours window — it renders an empty dashboard.`;
