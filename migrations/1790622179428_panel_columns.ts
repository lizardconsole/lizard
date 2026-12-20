import { sql, type Kysely } from "kysely";
import { DIALECT } from "@/lib/metadata";

interface PanelSpecRow {
  id: string;
  chart_spec: string;
}

interface ConnectionNameRow {
  id: string;
  name: string;
}

interface StoredPanelSpec {
  title?: string;
  query?: { connections?: string[] };
}

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("panels")
    .addColumn("title", "text", (c) => c.notNull().defaultTo(""))
    .execute();
  await db.schema
    .alterTable("panels")
    .addColumn("connections", "text", (c) => c.notNull().defaultTo("[]"))
    .execute();
  if (DIALECT === "postgres") {
    await sql`CREATE INDEX IF NOT EXISTS idx_panels_connections ON panels USING GIN ((connections::jsonb))`.execute(db);
  }
  await fillPanelColumns(db);
}

async function fillPanelColumns(db: Kysely<unknown>): Promise<void> {
  const { rows: connections } = await sql<ConnectionNameRow>`SELECT id, name FROM connections`.execute(db);
  const idByName = new Map(connections.map((c) => [c.name, c.id]));

  function connectionIds(spec: StoredPanelSpec): string[] {
    const names = spec.query?.connections;
    if (!names) return [];
    return names.flatMap((name) => idByName.get(name) ?? []);
  }

  const { rows: panels } = await sql<PanelSpecRow>`SELECT id, chart_spec FROM panels`.execute(db);
  for (const panel of panels) {
    let spec: StoredPanelSpec;
    try {
      spec = JSON.parse(panel.chart_spec) as StoredPanelSpec;
    } catch {
      continue;
    }
    spec.title ??= "";
    await sql`UPDATE panels SET title=${spec.title}, connections=${JSON.stringify(connectionIds(spec))} WHERE id=${panel.id}`.execute(db);
  }
}
