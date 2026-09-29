import type { Kysely } from "kysely";
import { flag } from "./columns";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("table_overrides")
    .ifNotExists()
    .addColumn("connection_id", "text", (c) => c.notNull())
    .addColumn("schema_name", "text", (c) => c.notNull())
    .addColumn("table_name", "text", (c) => c.notNull())
    .addColumn("hidden", "integer", flag(0))
    .addColumn("display_column", "text")
    .addColumn("label", "text")
    .addColumn("note", "text")
    .addColumn("primary_key", "text")
    .addColumn("searchable", "integer", flag(0))
    .addColumn("default_sort", "text")
    .addColumn("default_sort_dir", "text")
    .addColumn("tag_ids", "text")
    .addPrimaryKeyConstraint("table_overrides_pkey", ["connection_id", "schema_name", "table_name"])
    .execute();
}
