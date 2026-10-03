import type { Kysely } from "kysely";
import { flag } from "./columns";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("user_column_prefs")
    .ifNotExists()
    .addColumn("user_id", "text", (c) => c.notNull())
    .addColumn("connection_id", "text", (c) => c.notNull())
    .addColumn("schema_name", "text", (c) => c.notNull())
    .addColumn("table_name", "text", (c) => c.notNull())
    .addColumn("column_name", "text", (c) => c.notNull())
    .addColumn("hidden", "integer", flag(0))
    .addPrimaryKeyConstraint("user_column_prefs_pkey", ["user_id", "connection_id", "schema_name", "table_name", "column_name"])
    .execute();
}
