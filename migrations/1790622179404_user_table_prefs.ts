import type { Kysely } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("user_table_prefs")
    .ifNotExists()
    .addColumn("user_id", "text", (c) => c.notNull())
    .addColumn("connection_id", "text", (c) => c.notNull())
    .addColumn("schema_name", "text", (c) => c.notNull())
    .addColumn("table_name", "text", (c) => c.notNull())
    .addColumn("prefs", "text", (c) => c.notNull().defaultTo("{}"))
    .addPrimaryKeyConstraint("user_table_prefs_pkey", ["user_id", "connection_id", "schema_name", "table_name"])
    .execute();
}
