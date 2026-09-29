import type { Kysely } from "kysely";
import { createdAt, flag } from "./columns";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("dashboards")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("refresh_seconds", "integer")
    .addColumn("owner_id", "text", (c) => c.notNull().defaultTo(""))
    .addColumn("shared", "integer", flag(1))
    .addColumn("variables", "text", (c) => c.notNull().defaultTo("[]"))
    .addColumn("options", "text")
    .addColumn("created_at", "text", createdAt)
    .execute();
  await db.schema.createIndex("idx_dashboards_visibility").ifNotExists().on("dashboards").columns(["shared", "owner_id"]).execute();
}
