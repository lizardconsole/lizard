import type { Kysely } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("user_prefs")
    .ifNotExists()
    .addColumn("user_id", "text", (c) => c.notNull())
    .addColumn("key", "text", (c) => c.notNull())
    .addColumn("value", "text", (c) => c.notNull().defaultTo("{}"))
    .addPrimaryKeyConstraint("user_prefs_pkey", ["user_id", "key"])
    .execute();
}
