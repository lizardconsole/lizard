import type { Kysely } from "kysely";
import { createdAt, serialKey } from "./columns";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("dashboard_versions")
    .addColumn("id", "integer", serialKey)
    .addColumn("dashboard_id", "text", (c) => c.notNull().references("dashboards.id").onDelete("cascade"))
    .addColumn("created_at", "text", createdAt)
    .addColumn("created_by", "text")
    .addColumn("snapshot", "text", (c) => c.notNull())
    .execute();
  await db.schema.createIndex("idx_dashboard_versions_dashboard").on("dashboard_versions").columns(["dashboard_id", "id"]).execute();
}
