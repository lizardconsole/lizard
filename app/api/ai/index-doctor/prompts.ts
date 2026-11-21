import type { ConnectionConfig } from "@/lib/types";
import type { QueryGroup } from "@/lib/ai/index-doctor-batches";
import { schema2prompt } from "@/lib/introspect/dbml";

export const INDEX_DOCTOR_SYSTEM = `You are a database performance engineer reviewing the SQL behind a dashboard's panels.
You may see only part of the dashboard's queries at a time; judge each batch on its own.
Suggest B-tree indexes that would make these queries faster on the given schema.

Rules:
- Only use tables and columns that exist in the schema, spelled exactly as written there.
- Base every suggestion on how the panel SQL filters, joins, groups or sorts: put equality-filter columns first, then range-filter columns, then sort/group columns.
- At most 3 columns per index. Prefer one composite index over several single-column ones when the same query uses the columns together.
- The schema lists the indexes that already exist. Never suggest an index whose leading columns an existing index already covers, and never index a primary key column on its own.
- Skip tables that are tiny (a few hundred rows) unless a panel joins them heavily.
- Template placeholders such as {{name}} or :name stand for runtime values — treat them as literals in filters.
- Prefer a few high-impact suggestions over many speculative ones. Report an empty list when nothing would help.

Report your suggestions by calling the report_indexes tool exactly once.`;

function queryBlock(group: QueryGroup): string {
  const panels = group.panels.map((p) => `"${p.spec.title || "Untitled panel"}"`).join(", ");
  return `Query ${group.id} — used by ${panels}:\n\`\`\`sql\n${group.sql}\n\`\`\``;
}

export function indexDoctorPrompt(conn: ConnectionConfig, dbml: string, queries: QueryGroup[]): string {
  return [
    `Connection "${conn.name}" (${conn.engine === "mysql" ? "MySQL" : "PostgreSQL"}).`,
    `Schema (DBML, with existing indexes and approximate row counts as notes):\n${schema2prompt(dbml)}`,
    `Dashboard queries against this connection. Cite each suggestion's query ids (e.g. q1) in queryIds:\n\n${queries.map(queryBlock).join("\n\n")}`,
  ].join("\n\n");
}
