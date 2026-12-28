import type { SystemModelMessage } from "ai";
import type { DashboardPanelBrief, DashboardVariable } from "@/lib/types";
import { lines } from "@/lib/str";
import { LLM_PANEL_FIX_MAX_STEPS } from "@/config";
import type { ForcedConnection } from "../agent";
import { cachedSystemMessage, CHART_RULES, isMongoPlan, schemaSection, sqlRules } from "../prompts";
import type { Skeleton } from "../skeleton";

const PANEL_SIZE_RULE = "- Size: w2-12 (grid cols), h=40px rows. stat w2-4 h3-4; line/area/bar/pie w4-8 h6-8; table w6-12 h6-10.";
const VARIABLE_TYPE_RULE =
  '- Variable type: "text" free value. "select": staticOptions for an exactly-known fixed vocabulary (e.g. real enum), source (a query listing the distinct values) for a small/bounded value set. "autocomplete" (source required): large/unbounded values (names/emails/ids) to search, not pick from a list.';

const BRIEF_RULES = lines(
  "Plan the dashboard as panel briefs. Do NOT write panel queries — each brief is turned into a query separately, with only its own tables in view.",
  "- One brief per question the dashboard should answer; no two briefs answering the same question. Cover the request: headline stats, trends over time, breakdowns, and a detail table where useful.",
  "- title: what the panel shows. chartType: the visualization.",
  "- intent: one precise sentence a query writer can follow — the measure, grouping, filters and time grain, naming exact tables and columns from the schema.",
  "- tables: the tables the panel reads, exactly as named in the schema.",
  PANEL_SIZE_RULE,
  "- name: short, describes the dashboard as a whole.",
  "- Variables: only filters shared across panels (status/region/customer). Every query-backed variable needs a working source query.",
  VARIABLE_TYPE_RULE,
);

const SQL_VARIABLE_SOURCE_RULES = lines(
  "- source.valueField/labelField must be exact output column names of source.sql (alias with AS if the raw column/expression name differs) — a mismatch means the dropdown can't read its own options.",
  "- Autocomplete source SQL: filter on ${q} wrapped in [[ ... ]] — e.g. [[WHERE name ILIKE ${q | prepend: '%' | append: '%' | quote}]] — never ${q} bare, so it's a no-op before any search text is typed. Add a second optional clause looking up the selected value by its value column, e.g. [[WHERE id = ${value | quote}]]; ${q} and ${value} are never set together.",
);

const MONGO_VARIABLE_SOURCE_RULES = lines(
  "- Select/autocomplete source: an aggregate returning one document per option, e.g. db.orders.aggregate([{ $group: { _id: '$status' } }, { $project: { _id: 0, value: '$_id' } }]). valueField/labelField must be exact field names of those documents.",
  "- Autocomplete source: put the ${q} filter in its own optional stage — [[ { $match: { name: { $regex: ${q | quote}, $options: 'i' } } }, ]] — never ${q} bare, so it's a no-op before any search text is typed.",
);

const DATE_RANGE_DEFAULT_RULE = lines(
  "The dashboard has a date range filter that panels use where a date filter makes sense. Set the range it opens on, as datetime={value,unit}:",
  '- A rolling window back from now: unit = minutes, hours, days, weeks, months or years, with an integer value — e.g. {value:30,unit:"days"} or {value:6,unit:"hours"}.',
  "- A calendar-anchored range: unit = today, this_year or last_year, value=null. Use these only when the dashboard is genuinely about a calendar period (year-to-date revenue, today's operations), since they re-anchor rather than staying a fixed length.",
  "Size a rolling window to how often the data actually arrives: daily/weekly business records (orders, invoices, signups, tickets) want days or weeks; high-frequency telemetry (events, page views, logs, metrics) wants hours; slow-moving or seasonal data wants months. Never open orders-style data on a minutes or hours window — it renders an empty dashboard.",
);

export function outlineRules(mongo: boolean, wantsDateRange: boolean): string {
  return lines.dual(
    BRIEF_RULES,
    mongo ? MONGO_VARIABLE_SOURCE_RULES : SQL_VARIABLE_SOURCE_RULES,
    wantsDateRange && DATE_RANGE_DEFAULT_RULE,
  );
}

const TEMPLATE_RULE =
  "- Queries are Liquid templates with ${ } in place of {{ }}; {% %} tags and Liquid filters work as usual. ${x} inserts the raw value with NO escaping, so never wrap it in quotes yourself ('${x}' is an injection hole). Always pass values through a filter: quote (an escaped literal, or an escaped comma list for a multiselect) or ident (an escaped table/column name). Only a number variable goes bare.";

const SQL_PANEL_RULES = lines(
  CHART_RULES,
  TEMPLATE_RULE,
  "- Quoting: text/select/autocomplete use quote (col = ${var_name | quote}); build LIKE patterns before quoting (col ILIKE ${q | prepend: '%' | append: '%' | quote}); multiselect uses quote (col IN (${var_name | quote})); a variable naming a table or column uses ident (ORDER BY ${sort_col | ident}); number goes bare (LIMIT ${n}).",
  "- A filter the user can clear: wrap that clause in [[ ... ]]. A variable used outside [[ ... ]] makes the panel wait until the user picks a value, so only leave it bare when the panel is meaningless without it.",
);

const MONGO_PANEL_RULES = lines(
  '- stat: one aggregate — the command returns one document with one numeric field; viewType="stat", yFields=[that field].',
  "- xField/yFields/seriesField: top-level field names of the documents the command returns. After $group, $project the key out of _id into a named field — { $project: { _id: 0, status: '$_id', total: 1 } } — never chart _id.",
  "- pie only ≤8 categories. Bucket time with $dateTrunc to a sensible grain, then $sort by the x field.",
  TEMPLATE_RULE,
  "- Quoting: quote turns a value into an escaped JSON string — text/select/autocomplete: { status: ${var_name | quote} }; multiselect: { status: { $in: [${var_name | quote}] } }. number goes bare.",
  "- A filter the user can clear: wrap its whole $match stage in [[ ... ]] with the trailing comma inside — [[ { $match: { status: ${status | quote} } }, ]]. A variable used outside [[ ... ]] makes the panel wait until the user picks a value.",
  "- Use aggregate(). No $out/$merge, no JavaScript ($where/$function).",
);

const SQL_NO_DATE_RANGE_RULE =
  "The dashboard has no date range filter: never emit ${_from}/${_to} or any other date-range variable. Write fixed date predicates inline (e.g. expense_date >= CURRENT_DATE - INTERVAL '30 days') when the panel needs a time window.";

const MONGO_NO_DATE_RANGE_RULE =
  "The dashboard has no date range filter: never emit ${_from}/${_to} or any other date-range variable. Write fixed windows inline relative to now, e.g. { $match: { $expr: { $gte: ['$createdAt', { $dateSubtract: { startDate: '$$NOW', unit: 'day', amount: 30 } }] } } }.";

const SQL_DATE_RANGE_USAGE =
  "The dashboard has a date range filter. If a date filter makes sense for this panel, use ${_from}/${_to} (never a custom date variable) — bare, never inside quotes: col BETWEEN ${_from} AND ${_to}. Each substitutes as a complete literal, e.g. TIMESTAMP '2023-10-10T12:00:00'. Column stored as text: format it like the stored values, e.g. ${_from | date: \"%Y-%m-%d\" | quote}.";

const MONGO_DATE_RANGE_USAGE = lines(
  'The dashboard has a date range filter. If a date filter makes sense for this panel, use ${_from}/${_to} (never a custom date variable). Bare, each substitutes as a complete ISODate("2023-10-10T12:00:00"), so:',
  "- Date-typed field: use them bare, never wrapped in ISODate or quotes — { $match: { createdAt: { $gte: ${_from}, $lte: ${_to} } } }.",
  '- Field stored as a date string (check with preview_data): format them like the stored values — { createdAt: { $gte: ${_from | date: "%Y-%m-%d %H:%M:%S" | quote}, $lte: ${_to | date: "%Y-%m-%d %H:%M:%S" | quote} } }.',
  "A string compared with a Date never matches — it silently returns nothing.",
);

function dateRangeUsage(mongo: boolean, wantsDateRange: boolean): string {
  if (wantsDateRange) return mongo ? MONGO_DATE_RANGE_USAGE : SQL_DATE_RANGE_USAGE;
  return mongo ? MONGO_NO_DATE_RANGE_RULE : SQL_NO_DATE_RANGE_RULE;
}

function describeVariable(v: DashboardVariable): string {
  return `- \${${v.name}} — ${v.label} (${v.type})`;
}

function variablesSection(variables: DashboardVariable[]): string {
  if (variables.length === 0) return "The dashboard has no filter variables — use none.";
  return lines("Dashboard filter variables — use only these, and only where they apply to this panel:", variables.map(describeVariable));
}

export interface PanelRulesArgs {
  mongo: boolean;
  wantsDateRange: boolean;
  variables: DashboardVariable[];
}

export function panelRules({ mongo, wantsDateRange, variables }: PanelRulesArgs): string {
  return lines.dual(
    lines("Planning ONE PANEL of a dashboard. Additional rules:", mongo ? MONGO_PANEL_RULES : SQL_PANEL_RULES),
    dateRangeUsage(mongo, wantsDateRange),
    variablesSection(variables),
  );
}

export function panelQuestion(dashboardPrompt: string, brief: DashboardPanelBrief): string {
  return lines(
    `Dashboard request: ${dashboardPrompt}`,
    `Build only this panel — "${brief.title}" (${brief.chartType}): ${brief.intent}`,
    brief.tables.length > 0 && `Tables: ${brief.tables.join(", ")}`,
  );
}

export interface FixAgentPromptArgs {
  skeleton: Skeleton;
  forced: ForcedConnection | null;
  autoDetectRelations?: boolean;
  maxSteps?: number;
  hasVariables?: boolean;
}

export function fixAgentSystemPrompt({
  skeleton,
  forced,
  autoDetectRelations = false,
  maxSteps = LLM_PANEL_FIX_MAX_STEPS,
  hasVariables = false,
}: FixAgentPromptArgs): string {
  const guidance = "If the fix is clear from the schema and the failing query, call submit_fixes in turn 1.";

  const mongo = isMongoPlan(forced);
  return lines.dual(
    mongo ? "Lizard MongoDB Fix Agent." : "Lizard SQL Fix Agent.",
    lines(
      "Fix broken queries — each item below failed with a real execution error.",
      hasVariables && "- ${var} tokens are substituted before running — leave them untouched unless they are the bug.",
      mongo ? "- sql: one read-only MongoDB shell command." : "- SELECT only, one statement, no comments, no semicolons.",
      mongo
        ? "- Some items list requiredColumns — the command's output documents must carry exactly those top-level field names ($project the _id of a $group into a named field); a command that runs but is missing one is still broken."
        : "- Some items list requiredColumns — the query's output must include exactly those column names (alias with AS if needed); a query that runs but is missing one is still broken.",
      "- Keep existing target/connections/dialect unless multi-connection federated is needed.",
    ),
    schemaSection(skeleton),
    lines(guidance, `Budget: ${maxSteps} turns max, including the submit_fixes call.`),
    lines("RULES (strict):", sqlRules(forced, autoDetectRelations, false, false)),
  );
}

export function fixAgentSystemMessages(args: FixAgentPromptArgs): SystemModelMessage[] {
  return [cachedSystemMessage(fixAgentSystemPrompt(args))];
}
