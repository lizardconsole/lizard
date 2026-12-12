import type { Kysely } from "kysely";
import { createdAt } from "./columns";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("storages")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("name", "text", (c) => c.notNull().unique())
    .addColumn("label", "text")
    .addColumn("provider", "text", (c) => c.notNull())
    .addColumn("location", "text", (c) => c.notNull())
    .addColumn("options", "text")
    .addColumn("secret", "text")
    .addColumn("created_at", "text", createdAt)
    .execute();
}
