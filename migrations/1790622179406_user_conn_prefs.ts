import type { Kysely } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("user_conn_prefs")
    .ifNotExists()
    .addColumn("user_id", "text", (c) => c.notNull())
    .addColumn("connection_id", "text", (c) => c.notNull().references("connections.id").onDelete("cascade"))
    .addColumn("key", "text", (c) => c.notNull())
    .addColumn("value", "text", (c) => c.notNull().defaultTo("{}"))
    .addPrimaryKeyConstraint("user_conn_prefs_pkey", ["user_id", "connection_id", "key"])
    .execute();
}
