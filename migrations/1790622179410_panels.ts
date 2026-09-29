import type { Kysely } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("panels")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("dashboard_id", "text", (c) => c.notNull().references("dashboards.id").onDelete("cascade"))
    .addColumn("chart_spec", "text", (c) => c.notNull())
    .addColumn("x", "integer", (c) => c.notNull().defaultTo(0))
    .addColumn("y", "integer", (c) => c.notNull().defaultTo(0))
    .addColumn("w", "integer", (c) => c.notNull().defaultTo(6))
    .addColumn("h", "integer", (c) => c.notNull().defaultTo(8))
    .execute();
  await db.schema.createIndex("idx_panels_dashboard").ifNotExists().on("panels").column("dashboard_id").execute();
}
