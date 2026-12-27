import type { ConnectionCatalog } from "@/lib/types";
import { lines } from "@/lib/str";
import { schema2prompt } from "@/lib/introspect/dbml";

function describedAs(conn: ConnectionCatalog): string | null {
  return conn.description?.trim() || null;
}

function header(conn: ConnectionCatalog): string {
  const extras = [describedAs(conn), conn.tags?.length ? `tags: ${conn.tags.join(", ")}` : null].filter(Boolean);
  return `${conn.connectionName} — ${conn.engine} "${conn.database}"${extras.length ? ` (${extras.join("; ")})` : ""}`;
}

export const LABEL_SYSTEM = lines.dual(
  "Name database tables for non-DBAs browsing a microservice fleet.",
  lines(
    "For every table in the DBML return:",
    "- label: human Title Case name, abbreviations expanded, no schema, max 60 chars.",
    "- tags: 0-4 lowercase domain/role words (billing, auth, audit, lookup, junction…). Reuse the given vocabulary over synonyms. Skip any you are unsure of.",
    "- note: one short sentence on what it holds.",
  ),
  "connectionNote is unrelated to any table — only set it when separately asked to also review the connection's description, and leave it null otherwise.",
  "Use only the DBML as evidence. One entry per table.",
);

export const DESCRIPTION_SYSTEM = lines.dual(
  "Describe database tables and columns, so an AI assistant that writes queries picks the right ones and reads them correctly.",
  lines(
    "For every table in the DBML return:",
    "- note: one or two short sentences — what one row represents, and what the table is used for.",
    "- columns: {column, help} for columns whose meaning isn't obvious from the name and type. help is one short phrase, max 20 words: what the value means, its unit or format, what it points to, or which similar column to use instead.",
  ),
  "Skip self-explanatory columns (id, name, email, quantity, created_at) and columns a `Ref:` line already explains. If help would only restate the column name, omit the column; an empty columns list is fine.",
  'Never write about data types, or about what is missing, unknown or not specified ("exact values not defined", "currency not specified") — omit the column instead.',
  "Use only the DBML as evidence. Never invent what a code, status number or abbreviation stands for. Column names must exist verbatim. One entry per table.",
);

export const RELATIONSHIP_SYSTEM = lines.dual(
  "Find joins the schema implies but never declared.",
  "Every `Ref:` line already exists — propose none of them.",
  lines(
    "Propose a relationship when a column is evidently a reference (*_id/*_key/*_code matching a target table, a shared natural key, a note saying so):",
    "- fromSchema/fromTable: a SOURCE table.",
    "- toSchema/toTable: the referenced table.",
    "- pairs: {from, to} columns, target side normally its primary key. Several pairs only for a real composite key.",
    "- label / joinHint: short name, and any extra column that must also match. Null when none.",
    "- note: one sentence of evidence.",
  ),
  "Columns must exist verbatim; types must be compatible. Never join on id/created_at/status/type alone. Empty list when nothing is well-evidenced — precision over volume.",
);

export type ConnectionReview = "skip" | "with-labels" | "only";

export interface LabelPromptOptions {
  dbml: string;
  knownTags: string[];
  review: ConnectionReview;
}

export function labelPrompt(conn: ConnectionCatalog, opts: LabelPromptOptions): string {
  const dbml = schema2prompt(opts.dbml);
  if (opts.review === "only") {
    return lines.dual(
      header(conn),
      dbml,
      lines(describeTask(conn), "Every table above is already named — return an empty tables list and propose no labels."),
    );
  }
  return lines.dual(
    header(conn),
    dbml,
    opts.knownTags.length > 0 && `Tag vocabulary: ${opts.knownTags.join(", ")}`,
    opts.review === "with-labels" && describeTask(conn),
  );
}

function describeTask(conn: ConnectionCatalog): string {
  const described = describedAs(conn);
  return lines(
    `Connection description: ${described ? JSON.stringify(described) : "(none set)"}`,
    `If that's missing, or looks like placeholder/junk text (e.g. "lorem", "test", "TBD", "asdf"), set connectionNote to one short sentence saying so and suggesting what a real description should cover for this connection. Otherwise leave connectionNote null.`,
  );
}

export function descriptionPrompt(conn: ConnectionCatalog, dbml: string): string {
  return lines.dual(header(conn), schema2prompt(dbml));
}

export function relationshipPrompt(conn: ConnectionCatalog, dbml: string, sourceTables: string[]): string {
  return lines.dual(header(conn), `SOURCE tables: ${sourceTables.join(", ")}`, schema2prompt(dbml));
}
