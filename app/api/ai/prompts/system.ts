import { DBML_MEDIA_TYPE } from "@/lib/introspect/dbml";
import type { Skeleton, SkeletonDetail } from "../skeleton";

// How hard to push toward answering in one turn, per skeleton tier (see
// ../skeleton.ts). Only the "columns" tier can honestly tell the model it
// already has everything; claiming that when it holds table names alone
// just produces plans written against guessed column names.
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

// A truncated listing inverts the guidance above: the model must not treat
// what it can see as the whole world, and search_table_or_column — which
// queries the full catalog, not this excerpt — becomes the mandatory first
// move rather than an optional one.
const TRUNCATED_GUIDANCE =
  "Listing INCOMPLETE — cut off, more tables not shown. Never treat absent tables as nonexistent. Use search_table_or_column (full catalog) first, then describe_table.";

export function systemPrompt(
  skeleton: Skeleton,
  extraSystemRules: string,
  finalToolName: string,
  maxExplorationSteps: number,
): string {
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
${extraSystemRules}`;
}
