import type { ConnectionCatalog } from "@/lib/types";

function header(conn: ConnectionCatalog): string {
  const extras = [conn.description || null, conn.tags?.length ? `tags: ${conn.tags.join(", ")}` : null].filter(Boolean);
  return `${conn.connectionName} — ${conn.engine} "${conn.database}"${extras.length ? ` (${extras.join("; ")})` : ""}`;
}

export const LABEL_SYSTEM = `Name database tables for non-DBAs browsing a microservice fleet.

For every table in the DBML return:
- label: human Title Case name, abbreviations expanded, no schema, max 60 chars.
- tags: 0-4 lowercase domain/role words (billing, auth, audit, lookup, junction…). Reuse the given vocabulary over synonyms. Skip any you are unsure of.
- note: one short sentence on what it holds.

connectionNote is unrelated to any table — only set it when separately asked to also review the connection's description, and leave it null otherwise.

Use only the DBML as evidence. One entry per table.`;

export const RELATIONSHIP_SYSTEM = `Find joins the schema implies but never declared.

Declared foreign keys are \`Ref:\` lines; existing virtual ones are in column notes. Propose neither.

Propose a relationship when a column is evidently a reference (*_id/*_key/*_code matching a target table, a shared natural key, a note saying so):
- fromSchema/fromTable: a SOURCE table.
- toSchema/toTable: the referenced table.
- pairs: {from, to} columns, target side normally its primary key. Several pairs only for a real composite key.
- label / joinHint: short name, and any extra column that must also match. Null when none.
- note: one sentence of evidence.

Columns must exist verbatim; types must be compatible. Never join on id/created_at/status/type alone. Empty list when nothing is well-evidenced — precision over volume.`;

export function labelPrompt(
  conn: ConnectionCatalog,
  dbml: string,
  knownTags: string[],
  reviewConnection: boolean,
): string {
  const vocabulary = knownTags.length ? `\n\nTag vocabulary: ${knownTags.join(", ")}` : "";
  const review = reviewConnection
    ? `\n\nConnection description: ${conn.description ? JSON.stringify(conn.description) : "(none set)"}\nIf that's missing, or looks like placeholder/junk text (e.g. "lorem", "test", "TBD", "asdf"), set connectionNote to one short sentence saying so and suggesting what a real description should cover for this connection. Otherwise leave connectionNote null.`
    : "";
  return `${header(conn)}\n\n${dbml}${vocabulary}${review}`;
}

export function relationshipPrompt(conn: ConnectionCatalog, dbml: string, sourceTables: string[]): string {
  return `${header(conn)}\n\nSOURCE tables: ${sourceTables.join(", ")}\n\n${dbml}`;
}
