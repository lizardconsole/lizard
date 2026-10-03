import type { Kysely } from "kysely";
import { createdAt } from "./columns";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("record_comments")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("author_id", "text", (c) => c.notNull())
    .addColumn("author_name", "text")
    .addColumn("connection_id", "text", (c) => c.notNull())
    .addColumn("schema_name", "text", (c) => c.notNull())
    .addColumn("table_name", "text", (c) => c.notNull())
    .addColumn("pk_key", "text", (c) => c.notNull())
    .addColumn("body", "text", (c) => c.notNull())
    .addColumn("created_at", "text", createdAt)
    .execute();
  await db.schema
    .createIndex("idx_record_comments_target")
    .ifNotExists()
    .on("record_comments")
    .columns(["connection_id", "schema_name", "table_name", "pk_key"])
    .execute();
}
