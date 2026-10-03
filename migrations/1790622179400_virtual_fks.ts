import type { Kysely } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("virtual_fks")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("from_connection", "text", (c) => c.notNull())
    .addColumn("from_schema", "text", (c) => c.notNull())
    .addColumn("from_table", "text", (c) => c.notNull())
    .addColumn("to_connection", "text", (c) => c.notNull())
    .addColumn("to_schema", "text", (c) => c.notNull())
    .addColumn("to_table", "text", (c) => c.notNull())
    .addColumn("pairs", "text", (c) => c.notNull())
    .addColumn("constants", "text", (c) => c.notNull())
    .addColumn("label", "text")
    .addColumn("join_hint", "text")
    .execute();
}
