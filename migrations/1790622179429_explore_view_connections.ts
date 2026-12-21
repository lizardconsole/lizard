import { sql, type Kysely } from "kysely";
import { DIALECT } from "@/lib/metadata";

interface ViewSpecRow {
  id: string;
  spec: string;
}

interface ConnectionNameRow {
  id: string;
  name: string;
}

interface StoredViewSpec {
  query?: { connections?: string[] };
}

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("explore_views")
    .addColumn("connections", "text", (c) => c.notNull().defaultTo("[]"))
    .execute();
  if (DIALECT === "postgres") {
    await sql`CREATE INDEX IF NOT EXISTS idx_explore_views_connections ON explore_views USING GIN ((connections::jsonb))`.execute(db);
  }
  await fillViewConnections(db);
}

async function fillViewConnections(db: Kysely<unknown>): Promise<void> {
  const { rows: connections } = await sql<ConnectionNameRow>`SELECT id, name FROM connections`.execute(db);
  const idByName = new Map(connections.map((c) => [c.name, c.id]));

  function connectionIds(spec: StoredViewSpec): string[] {
    const names = spec.query?.connections;
    if (!names) return [];
    return names.flatMap((name) => idByName.get(name) ?? []);
  }

  const { rows: views } = await sql<ViewSpecRow>`SELECT id, spec FROM explore_views`.execute(db);
  for (const view of views) {
    let spec: StoredViewSpec;
    try {
      spec = JSON.parse(view.spec) as StoredViewSpec;
    } catch {
      continue;
    }
    const ids = connectionIds(spec);
    if (ids.length === 0) continue;
    await sql`UPDATE explore_views SET connections=${JSON.stringify(ids)} WHERE id=${view.id}`.execute(db);
  }
}
