import type { Kysely } from "kysely";
import { flag } from "./columns";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("column_overrides")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("connection_id", "text", (c) => c.notNull())
    .addColumn("schema_name", "text", (c) => c.notNull())
    .addColumn("table_name", "text", (c) => c.notNull())
    .addColumn("column_name", "text", (c) => c.notNull())
    .addColumn("label", "text")
    .addColumn("widget", "text")
    .addColumn("hidden", "integer", flag(0))
    .addColumn("readonly", "integer", flag(0))
    .addColumn("sort_order", "integer")
    .addColumn("help", "text")
    .addColumn("redacted", "integer", flag(0))
    .addColumn("options", "text")
    .addColumn("hidden_in_grid", "integer", flag(0))
    .addColumn("show_on_card", "integer", flag(0))
    .addColumn("extra", "text")
    .execute();
  await db.schema.createIndex("idx_column_overrides_connection").ifNotExists().on("column_overrides").column("connection_id").execute();
}
