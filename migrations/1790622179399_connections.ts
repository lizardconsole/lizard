import type { Kysely } from "kysely";
import { createdAt, flag } from "./columns";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("connections")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("name", "text", (c) => c.notNull().unique())
    .addColumn("label", "text")
    .addColumn("engine", "text", (c) => c.notNull().defaultTo("postgres"))
    .addColumn("host", "text", (c) => c.notNull())
    .addColumn("port", "integer", (c) => c.notNull())
    .addColumn("database", "text", (c) => c.notNull())
    .addColumn("read_user", "text", (c) => c.notNull())
    .addColumn("read_password", "text", (c) => c.notNull())
    .addColumn("write_user", "text")
    .addColumn("write_password", "text")
    .addColumn("ssl", "integer", flag(0))
    .addColumn("allowed_schemas", "text")
    .addColumn("options", "text")
    .addColumn("disabled", "integer", flag(0))
    .addColumn("read_only", "integer", flag(0))
    .addColumn("description", "text")
    .addColumn("created_at", "text", createdAt)
    .execute();
}
