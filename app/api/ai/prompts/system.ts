// Base system-prompt wrapper shared by every planning-agent call (query and
// chart alike): the model's role, the schema skeleton, tool-usage
// instructions, and the strict-rules header. Caller-specific rules (see
// ./query.ts) are appended at the end via extraSystemRules.
//
// Style note: written tersely on purpose — this is model input, not prose
// for a human to read. Drop linking verbs (is/are/am) and articles where
// the meaning survives without them; every extra word is extra tokens on
// every step of the tool loop.
import type { Skeleton, SkeletonDetail } from "../skeleton";

// How hard to push toward answering in one turn, per skeleton tier (see
// ../skeleton.ts). Only the "columns" tier can honestly tell the model it
// already has everything; claiming that when it holds table names alone
// just produces plans written against guessed column names.
const HEADING: Record<SkeletonDetail, string> = {
  columns: "Schema (complete — every column, with type/pk/fk→ref/enum):",
  names: "Schema (tables and column names, no types):",
  tables: "Schema (table names only):",
};

const TOOL_GUIDANCE: Record<SkeletonDetail, string> = {
  columns:
    "Above complete. Call TOOL in turn 1. Tools only if a needed table looks absent, or to confirm a cross-connection relation.",
  names:
    "Column names above complete; types and enum values not. describe_table only where a type or enum value decides the SQL — else call TOOL in turn 1.",
  tables:
    "Look up tables via tools when column names or relations are ambiguous. If table structure clear from the skeleton or prompt, call TOOL immediately in turn 1.",
};

// A truncated listing inverts the guidance above: the model must not treat
// what it can see as the whole world, and search_schema — which queries the
// full catalog, not this excerpt — becomes the mandatory first move rather
// than an optional one.
const TRUNCATED_GUIDANCE =
  "The listing above is INCOMPLETE — it was cut off, and many tables are not shown. Never conclude a table doesn't exist because it's missing here. Start with search_schema (it covers everything, not just the listing) to locate tables, then describe_table them.";

export function systemPrompt(skeleton: Skeleton, extraSystemRules: string, finalToolName: string): string {
  const guidance = skeleton.truncated
    ? TRUNCATED_GUIDANCE
    : TOOL_GUIDANCE[skeleton.detail].replaceAll("TOOL", finalToolName);
  return `Lizard SQL planner. Today: ${new Date().toISOString().slice(0, 10)}.

${skeleton.truncated ? "Schema (PARTIAL listing of table names — not all tables shown):" : HEADING[skeleton.detail]}

${skeleton.text}

${guidance} Batch tool calls per turn; skip tables not needed.

RULES (strict):
- SELECT only. One statement. No comments. No semicolons. No DML/DDL.
${extraSystemRules}`;
}
