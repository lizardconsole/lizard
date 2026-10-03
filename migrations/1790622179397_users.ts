import type { Kysely } from "kysely";
import { createdAt, flag } from "./columns";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("users")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("email", "text", (c) => c.notNull().unique())
    .addColumn("name", "text")
    .addColumn("password_hash", "text", (c) => c.notNull())
    .addColumn("role", "text", (c) => c.notNull().defaultTo("viewer"))
    .addColumn("disabled", "integer", flag(0))
    .addColumn("created_at", "text", createdAt)
    .execute();
}
