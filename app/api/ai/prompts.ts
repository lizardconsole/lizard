import type { SystemModelMessage } from "ai";
import { AI_PROMPT_CACHE_TTL } from "@/config";
import { DBML_MEDIA_TYPE } from "@/lib/introspect/dbml";
import { lines } from "@/lib/str";
import type { AiPromptVariable } from "@/lib/types";
import type { ForcedConnection } from "./agent";
import type { Skeleton, SkeletonDetail } from "./skeleton";

export const HEADING: Record<SkeletonDetail, string> = {
  dbml: `Schema as DBML (${DBML_MEDIA_TYPE}) — complete: every column with its type and settings, Ref lines for foreign keys. \`//\` lines are comments; a relation marked VIRTUAL RELATIONSHIP is joinable but has no foreign key in the database:`,
  columns: "Schema (complete — every column, with type/pk/fk→ref/enum):",
  names: "Schema (tables and column names, no types):",
  tables: "Schema (table names only):",
};

const TOOL_GUIDANCE: Record<SkeletonDetail, string> = {
  dbml: "Above complete. Call TOOL in turn 1. Tools only if a needed table looks absent, or to confirm a cross-connection relation.",
  columns: "Above complete. Call TOOL in turn 1. Tools only if a needed table looks absent, or to confirm a cross-connection relation.",
  names:
    "Column names above complete; types and enum values not. describe_table only where a type or enum value decides the SQL — else call TOOL in turn 1.",
  tables:
    "Look up tables via tools when column names or relations are ambiguous. If table structure clear from the skeleton or prompt, call TOOL immediately in turn 1.",
};

const TRUNCATED_GUIDANCE =
  "Listing INCOMPLETE — cut off, more tables not shown. Never treat absent tables as nonexistent. Use search_table_or_column (full catalog) first, then describe_table.";

export interface SystemPromptArgs {
  skeleton: Skeleton;
  rules: string;
  finalToolName: string;
  maxExplorationSteps: number;
}

export function schemaHeading(skeleton: Skeleton): string {
  return skeleton.truncated ? "Schema (PARTIAL listing of table names — not all tables shown):" : HEADING[skeleton.detail];
}

export function schemaBody(skeleton: Skeleton): string {
  return skeleton.detail === "dbml" ? `\`\`\`dbml\n${skeleton.text}\n\`\`\`` : skeleton.text;
}

export function systemPrompt({ skeleton, rules, finalToolName, maxExplorationSteps }: SystemPromptArgs): string {
  const guidance = skeleton.truncated ? TRUNCATED_GUIDANCE : TOOL_GUIDANCE[skeleton.detail].replaceAll("TOOL", finalToolName);
  return lines.dual(
    "Lizard SQL planner.",
    schemaHeading(skeleton),
    schemaBody(skeleton),
    `${guidance} Batch tool calls per turn; skip tables not needed. Budget: ${maxExplorationSteps} turns max before calling ${finalToolName}.`,
    lines(
      "RULES (strict):",
      "- SELECT only. One statement. No comments. No semicolons.",
      "- Never invent a literal filter value. Before filtering a text or enum column on a specific value, confirm how that value is actually stored (preview_data, or search_table_or_column) instead of assuming its spelling, casing or encoding.",
      "- Never query or reference tables that do not exist in the provided Schema. Only use tables explicitly present in the schema skeleton or verified via exploration tools. If a requested entity/table is not in the active connection scope, never invent table names.",
      rules,
    ),
  );
}

export const CACHE_CONTROL = { type: "ephemeral", ttl: AI_PROMPT_CACHE_TTL } as const;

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
}

export function systemMessages(args: SystemMessagesArgs): SystemModelMessage[] {
  const messages: SystemModelMessage[] = [cachedSystemMessage(systemPrompt(args))];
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
    lines("The generated SQL encountered a database execution error:", `"${error}"`),
    `Please fix the SQL statement so it executes correctly without this error. Re-call ${finalToolName} with the corrected plan.`,
  );
}

export function joinRule(autoDetectRelations: boolean): string {
  if (autoDetectRelations) return "- Joins: verify guessed relations using test_relation.";
  return "- Joins: real FK or declared VIRTUAL FK only (Ref lines / fk → column notes / get_relations) — never match on column names alone. No relation → single table, or note in explanation.";
}

function sharedRules(autoDetectRelations: boolean, includeExplanation = true, includeMetadata = true): string {
  return lines(
    joinRule(autoDetectRelations),
    "- Enum values: exact match, as listed in enum notes.",
    "- Top-N questions: explicit LIMIT. Keep result sets small, aggregate where sensible.",
    includeExplanation && "- explanation: 1-2 plain sentences — what the query does, which services touched.",
    includeMetadata && "- tablesUsed: list of table names touched in the query (e.g. ['orders', 'customers']).",
    includeMetadata && "- filtersApplied: list of filter conditions applied (e.g. [\"status = 'completed'\", 'date >= 2026-01-01']).",
    includeMetadata && "- assumptions: any business assumptions made (e.g. ['excl soft-deleted records', 'currency assumed in USD']).",
  );
}

function tableRefRule({ dialect, target }: ForcedConnection): string {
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
    `- Cross-connection joins: no real FKs — use VIRTUAL FK hints / get_relations for join columns.`,
    sharedRules(autoDetectRelations, includeExplanation, includeMetadata),
  );
}

export const QUERY_CHART_HINT_RULES = lines(
  '- stat: single aggregate — one row, one value; chartTypeHints=["stat"], yFields=[that column].',
  "- xField/yFields: output columns of the SQL only.",
);

export const CHART_RULES = lines(
  '- stat: single aggregate (COUNT/SUM/AVG/etc.) — one row, one value; chartType="stat", yFields=[that column].',
  "- xField/yFields: output columns of the SQL only.",
  "- pie only ≤8 categories. seriesField: categorical column to split by.",
  "- Aggregate to a sensible grain (e.g. monthly), ORDER BY x.",
);

export function variableRules(variables?: AiPromptVariable[]): string {
  if (!variables || variables.length === 0) return "";
  return lines(
    "AVAILABLE DASHBOARD VARIABLES (use Grafana-style ${var_name} token syntax in SQL WHERE clauses when appropriate):",
    variables.map((v) => {
      if (v.type === "daterange") {
        return `- Date range variable "${v.label}": use token \${${v.name}.from} for start (${v.from}) and \${${v.name}.to} for end (${v.to})`;
      }
      return `- Variable "${v.label}": use token \${${v.name}} (type: ${v.type}${v.value ? `, current value: "${v.value}"` : ""})`;
    }),
    "- Leverage these ${var_name} (or ${var_name.from} / ${var_name.to} for date ranges) tokens in SQL filtering instead of hardcoding static values whenever the prompt requests filtering by these parameters.",
  );
}
