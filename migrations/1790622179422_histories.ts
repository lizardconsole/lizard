import type { Kysely } from "kysely";
import { createdAt } from "./columns";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("histories")
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("connection_id", "text", (c) => c.notNull())
    .addColumn("schema", "text", (c) => c.notNull())
    .addColumn("table", "text", (c) => c.notNull())
    .addColumn("pk", "text", (c) => c.notNull())
    .addColumn("revision", "integer", (c) => c.notNull())
    .addColumn("action", "text", (c) => c.notNull())
    .addColumn("data", "text")
    .addColumn("actor", "text")
    .addColumn("created_at", "text", createdAt)
    .execute();
  await db.schema.createIndex("idx_histories_table").on("histories").columns(["connection_id", "schema", "table", "id"]).execute();
  await db.schema.createIndex("idx_histories_row").on("histories").columns(["connection_id", "schema", "table", "pk", "revision"]).execute();
  await db.schema.createIndex("idx_histories_actor").on("histories").columns(["actor", "id"]).execute();
}
