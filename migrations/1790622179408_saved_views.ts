import type { Kysely } from "kysely";
import { createdAt, flag } from "./columns";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("saved_views")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("owner_id", "text", (c) => c.notNull())
    .addColumn("shared", "integer", flag(1))
    .addColumn("connection_id", "text", (c) => c.notNull())
    .addColumn("schema_name", "text", (c) => c.notNull())
    .addColumn("table_name", "text", (c) => c.notNull())
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("config", "text", (c) => c.notNull())
    .addColumn("created_at", "text", createdAt)
    .execute();
  await db.schema
    .createIndex("idx_saved_views_target")
    .ifNotExists()
    .on("saved_views")
    .columns(["connection_id", "schema_name", "table_name"])
    .execute();
}
