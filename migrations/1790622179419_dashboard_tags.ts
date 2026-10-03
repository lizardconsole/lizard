import type { Kysely } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("dashboard_tags")
    .ifNotExists()
    .addColumn("dashboard_id", "text", (c) => c.notNull().references("dashboards.id").onDelete("cascade"))
    .addColumn("tag_id", "integer", (c) => c.notNull().references("tags.id").onDelete("cascade"))
    .addPrimaryKeyConstraint("dashboard_tags_pkey", ["dashboard_id", "tag_id"])
    .execute();
  await db.schema.createIndex("idx_dashboard_tags_tag").ifNotExists().on("dashboard_tags").column("tag_id").execute();
}
