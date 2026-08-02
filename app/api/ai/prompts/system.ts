// Base system-prompt wrapper shared by every planning-agent call (query and
// chart alike): the model's role, the schema skeleton, tool-usage
// instructions, and the strict-rules header. Caller-specific rules (see
// ./query.ts) are appended at the end via extraSystemRules.
//
// Style note: written tersely on purpose — this is model input, not prose
// for a human to read. Drop linking verbs (is/are/am) and articles where
// the meaning survives without them; every extra word is extra tokens on
// every step of the tool loop.
export function systemPrompt(skeleton: string, extraSystemRules: string, finalToolName: string): string {
  return `Lizard SQL planner. Today: ${new Date().toISOString().slice(0, 10)}.

Schema (names only):

${skeleton}

Look up tables via tools when column names or relations are ambiguous. If table structure is clear from the skeleton or prompt, call ${finalToolName} immediately in turn 1. Batch tool calls per turn; skip tables not needed.

RULES (strict):
- SELECT only. One statement. No comments. No semicolons. No DML/DDL.
${extraSystemRules}`;
}
