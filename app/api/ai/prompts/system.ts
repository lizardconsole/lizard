import type { SystemModelMessage } from "ai";
import { AI_PROMPT_CACHE_TTL } from "@/config";
import { DBML_MEDIA_TYPE } from "@/lib/introspect/dbml";
import type { Skeleton, SkeletonDetail } from "../skeleton";

const HEADING: Record<SkeletonDetail, string> = {
  dbml: `Schema as DBML (${DBML_MEDIA_TYPE}) — complete: every column with its type and settings, Ref lines for foreign keys. \`//\` lines are comments; a relation marked VIRTUAL RELATIONSHIP is joinable but has no foreign key in the database:`,
  columns: "Schema (complete — every column, with type/pk/fk→ref/enum):",
  names: "Schema (tables and column names, no types):",
  tables: "Schema (table names only):",
};

const TOOL_GUIDANCE: Record<SkeletonDetail, string> = {
  dbml: "Above complete. Call TOOL in turn 1. Tools only if a needed table looks absent, or to confirm a cross-connection relation.",
  columns:
    "Above complete. Call TOOL in turn 1. Tools only if a needed table looks absent, or to confirm a cross-connection relation.",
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

export function systemPrompt({ skeleton, rules, finalToolName, maxExplorationSteps }: SystemPromptArgs): string {
  const guidance = skeleton.truncated
    ? TRUNCATED_GUIDANCE
    : TOOL_GUIDANCE[skeleton.detail].replaceAll("TOOL", finalToolName);
  const body = skeleton.detail === "dbml" ? `\`\`\`dbml\n${skeleton.text}\n\`\`\`` : skeleton.text;
  return `Lizard SQL planner.

${skeleton.truncated ? "Schema (PARTIAL listing of table names — not all tables shown):" : HEADING[skeleton.detail]}

${body}

${guidance} Batch tool calls per turn; skip tables not needed. Budget: ${maxExplorationSteps} turns max before calling ${finalToolName}.

RULES (strict):
- SELECT only. One statement. No comments. No semicolons.
- Never invent a literal filter value. Before filtering a text or enum column on a specific value, confirm how that value is actually stored (preview_data, or search_table_or_column) instead of assuming its spelling, casing or encoding.
- Never query or reference tables that do not exist in the provided Schema. Only use tables explicitly present in the schema skeleton or verified via exploration tools. If a requested entity/table is not in the active connection scope, never invent table names.
${rules}`;
}

export const CACHE_CONTROL = { type: "ephemeral", ttl: AI_PROMPT_CACHE_TTL } as const;

export interface SystemMessagesArgs extends SystemPromptArgs {
  today: string;
  followUp: boolean;
}

export function systemMessages(args: SystemMessagesArgs): SystemModelMessage[] {
  const messages: SystemModelMessage[] = [
    {
      role: "system",
      content: systemPrompt(args),
      providerOptions: { anthropic: { cacheControl: CACHE_CONTROL } },
    },
  ];
  if (args.followUp) {
    messages.push({
      role: "system",
      content: `Today: ${args.today}\n\nConversation context:
- Previous messages contain prior user requests and previously generated SQL.
- If the latest user message is a refinement or follow-up (e.g. adding filters, groupings, joins, or extra columns), build upon the prior query logic and relevant tables.
- If the latest user message asks a new or unrelated question, answer the new request directly using the relevant tables without carrying over unrelated prior filters.
- Trust the tables/columns the prior turn already used — do not re-explore or re-verify them. If the refinement only changes grouping, date range, filter values already known from the conversation, sorting, or similar SQL-only edits, call ${args.finalToolName} immediately with no exploration tool calls. Only use exploration tools for something genuinely new to this turn (a table/column not seen before, or a literal value whose exact stored spelling you don't already know).
- You must call the ${args.finalToolName} tool to submit the finished plan for the latest user turn.`,
    });
  }
  return messages;
}
