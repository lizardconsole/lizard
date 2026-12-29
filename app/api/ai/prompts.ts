import type { SystemModelMessage } from "ai";
import { LLM_PROMPT_CACHE_TTL } from "@/config";
import { DATETIME_VARIABLE_NAME, FROM_VARIABLE_NAME, TO_VARIABLE_NAME } from "@/lib/dashboard-variables";
import { lines } from "@/lib/str";
import { schema2prompt } from "@/lib/introspect/dbml";
import type { AiPromptVariable } from "@/lib/types";
import type { ForcedConnection } from "./agent";
import type { Skeleton } from "./skeleton";

export interface SystemPromptArgs {
  skeleton: Skeleton;
  rules: string;
  finalToolName: string;
  maxExplorationSteps: number;
  forced?: ForcedConnection | null | undefined;
}

export function isMongoPlan(forced: ForcedConnection | null | undefined): boolean {
  return forced?.dialect === "mongo";
}

const SQL_BASE_RULES = lines(
  "- SELECT only. One statement. No comments. No semicolons.",
  "- Never invent a literal filter value. Before filtering a text or enum column on a specific value, confirm how that value is actually stored (preview_data, or search_table_or_column) instead of assuming its spelling, casing or encoding.",
  "- Never query or reference tables that do not exist in the provided Schema. Only use tables explicitly present in the schema skeleton or verified via exploration tools. If a requested entity/table is not in the active connection scope, never invent table names.",
);

const MONGO_BASE_RULES = lines(
  "- sql: one read-only MongoDB shell command.",
  "- <key> in a field path stands for any key of a dynamic-key object.",
  "- Only collections and fields from the schema or tool results; never invent a filter value.",
);

export function schemaSection(skeleton: Skeleton): string {
  return schema2prompt(lines.dual(skeleton.tableIndex, skeleton.text));
}

function stableSchemaSection(skeleton: Skeleton): string {
  return skeleton.tableIndex ? schema2prompt(skeleton.tableIndex) : schemaSection(skeleton);
}

function turnGuidance(skeleton: Skeleton, finalToolName: string, maxExplorationSteps: number): string {
  const first = skeleton.complete ? `Schema is complete — call ${finalToolName} in turn 1 when it answers the question. ` : "";
  return `${first}Batch tool calls per turn. Budget: ${maxExplorationSteps} turns max before calling ${finalToolName}.`;
}

export function systemPrompt({ skeleton, rules, finalToolName, maxExplorationSteps, forced }: SystemPromptArgs): string {
  const mongo = isMongoPlan(forced);
  return lines.dual(
    mongo ? "Lizard MongoDB query planner." : "Lizard SQL planner.",
    stableSchemaSection(skeleton),
    turnGuidance(skeleton, finalToolName, maxExplorationSteps),
    lines("RULES (strict):", mongo ? MONGO_BASE_RULES : SQL_BASE_RULES, rules),
  );
}

export const CACHE_CONTROL = { type: "ephemeral", ttl: LLM_PROMPT_CACHE_TTL } as const;

export function cachedSystemMessage(content: string): SystemModelMessage {
  return {
    role: "system",
    content,
    providerOptions: { anthropic: { cacheControl: CACHE_CONTROL } },
  };
}

export interface SystemMessagesArgs extends SystemPromptArgs {
  today: string;
  followUp: boolean;
  examples?: string | undefined;
}

export function systemMessages(args: SystemMessagesArgs): SystemModelMessage[] {
  const messages: SystemModelMessage[] = [cachedSystemMessage(systemPrompt(args))];
  if (args.skeleton.tableIndex) messages.push({ role: "system", content: schema2prompt(args.skeleton.text) });
  if (args.examples) messages.push({ role: "system", content: args.examples });
  if (args.followUp) {
    messages.push({
      role: "system",
      content: lines.dual(
        `Today: ${args.today}`,
        lines(
          "Conversation context:",
          "- Previous messages contain prior user requests and previously generated SQL.",
          "- If the latest user message is a refinement or follow-up (e.g. adding filters, groupings, joins, or extra columns), build upon the prior query logic and relevant tables.",
          "- If the latest user message asks a new or unrelated question, answer the new request directly using the relevant tables without carrying over unrelated prior filters.",
          `- Trust the tables/columns the prior turn already used — do not re-explore or re-verify them. If the refinement only changes grouping, date range, filter values already known from the conversation, sorting, or similar SQL-only edits, call ${args.finalToolName} immediately with no exploration tool calls. Only use exploration tools for something genuinely new to this turn (a table/column not seen before, or a literal value whose exact stored spelling you don't already know).`,
          `- You must call the ${args.finalToolName} tool to submit the finished plan for the latest user turn.`,
        ),
      ),
    });
  }
  return messages;
}

export function todayQuestion(today: string, question: string): string {
  return lines.dual(`Today: ${today}`, question);
}

export function healErrorMessage(error: string | undefined, finalToolName: string): string {
  return lines.dual(
    lines("The generated query failed validation:", `"${error}"`),
    `Please fix the query so it resolves this problem. Re-call ${finalToolName} with the corrected plan.`,
  );
}

export function joinRule(autoDetectRelations: boolean): string {
  if (autoDetectRelations) return "- Joins: verify guessed relations using test_relation.";
  return "- Joins: only on Ref lines / get_relations — never match on column names alone. No relation → single table, or note in explanation.";
}

function sharedRules(autoDetectRelations: boolean, includeExplanation = true, includeMetadata = true): string {
  return lines(
    joinRule(autoDetectRelations),
    "- Enum values: exact match, as listed in enum notes.",
    "- Top-N questions: explicit limit. Keep result sets small, aggregate where sensible.",
    includeExplanation && "- explanation: 1-2 plain sentences — what the query does, which services touched.",
    includeMetadata && "- tablesUsed: list of table names touched in the query (e.g. ['orders', 'customers']).",
    includeMetadata && "- filtersApplied: list of filter conditions applied (e.g. [\"status = 'completed'\", 'date >= 2026-01-01']).",
    includeMetadata && "- assumptions: any business assumptions made (e.g. ['excl soft-deleted records', 'currency assumed in USD']).",
  );
}

function tableRefRule({ dialect, target }: ForcedConnection): string {
  if (dialect === "mongo") return "db.<collection>";
  if (dialect === "mysql") return "table only, no schema/db prefix";
  if (dialect === "postgres") return "schema.table (e.g. public.tablename — always qualify with the schema name)";
  if (dialect === "duckdb" && target === "single")
    return "table only, or connection.table (file connection — tables sit directly under the connection name)";
  if (dialect === "duckdb") return "connection.schema.table (no native dialect — via federated engine)";
  return "schema.table";
}

export function sqlRules(
  forced: ForcedConnection | null,
  autoDetectRelations = false,
  includeExplanation = true,
  includeMetadata = true,
): string {
  if (forced) {
    return lines(
      `- Scoped to one connection: target="${forced.target}", dialect="${forced.dialect}", connections=["${forced.name}"]. Table refs: ${tableRefRule(forced)}.`,
      sharedRules(autoDetectRelations, includeExplanation, includeMetadata),
    );
  }
  return lines(
    `- target: "single" (1 connection — dialect=that engine; postgres tables as schema.table, mysql as table only, no schema/db prefix) or "federated" (>1 connection — dialect="duckdb"; every table as connection.schema.table, mysql db maps to a same-named schema; file connections (duckdb engine) as connection.table).`,
    `- DuckDB ≈ Postgres — date_trunc/intervals/joins/CTEs all work; prefer ANSI SQL valid in both.`,
    sharedRules(autoDetectRelations, includeExplanation, includeMetadata),
  );
}

export const QUERY_CHART_HINT_RULES = lines(
  '- stat: single aggregate — one row, one value; chartTypeHints=["stat"], yFields=[that column].',
  "- xField/yFields: output columns of the SQL only.",
);

export const CHART_RULES = lines(
  '- stat: single aggregate (COUNT/SUM/AVG/etc.) — one row, one value; viewType="stat", yFields=[that column].',
  "- xField/yFields: output columns of the SQL only.",
  "- pie only ≤8 categories. seriesField: categorical column to split by.",
  "- Aggregate to a sensible grain (e.g. monthly), ORDER BY x.",
);

export function variableRules(variables?: AiPromptVariable[]): string {
  if (!variables || variables.length === 0) return "";
  return lines(
    "AVAILABLE DASHBOARD VARIABLES (use Grafana-style ${var_name} token syntax in SQL WHERE clauses when appropriate):",
    variables.map((v) => {
      if (v.name === DATETIME_VARIABLE_NAME) {
        return `- Dashboard date range "${v.label}": use \${${FROM_VARIABLE_NAME}} for start (${v.from}) and \${${TO_VARIABLE_NAME}} for end (${v.to}) without quotes, each becomes a complete timestamp literal (ISODate in MongoDB)`;
      }
      if (v.type === "daterange" || v.type === "datetimerange") {
        return `- Date range variable "${v.label}": use token \${${v.name}.from} for start (${v.from}) and \${${v.name}.to} for end (${v.to}) without quotes, each becomes a complete timestamp literal (ISODate in MongoDB)`;
      }
      if (v.type === "date" || v.type === "datetime") {
        return `- Date variable "${v.label}": use token \${${v.name}} without quotes, it becomes a complete timestamp literal (ISODate in MongoDB). To match its whole day: from \${${v.name} | start} up to but not including \${${v.name} | start: 'day', 1}, never wrapping the column in DATE(). Other units: 'hour', 'week', 'month', 'quarter', 'year'`;
      }
      return `- Variable "${v.label}": use token \${${v.name}} (type: ${v.type}${v.value ? `, current value: "${v.value}"` : ""})`;
    }),
    "- Leverage these ${var_name} (or ${var_name.from} / ${var_name.to} for date ranges) tokens in SQL filtering instead of hardcoding static values whenever the prompt requests filtering by these parameters.",
  );
}
