import { sql, type Kysely } from "kysely";
import { bigSerialType, createdAt, serialKey } from "./columns";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("audit_log")
    .ifNotExists()
    .addColumn("id", bigSerialType, serialKey)
    .addColumn("actor", "text", (c) => c.notNull().defaultTo("admin"))
    .addColumn("action", "text", (c) => c.notNull())
    .addColumn("sql", "text")
    .addColumn("connections", "text")
    .addColumn("row_count", "integer")
    .addColumn("duration_ms", "integer")
    .addColumn("error", "text")
    .addColumn("created_at", "text", createdAt)
    .execute();
  await db.schema.createIndex("idx_audit_log_created_at").ifNotExists().on("audit_log").columns(["created_at", "action"]).execute();
  await db.schema.createIndex("idx_audit_log_actor").ifNotExists().on("audit_log").columns(["actor", "id"]).execute();
  await db.schema
    .createIndex("idx_audit_log_error")
    .ifNotExists()
    .on("audit_log")
    .column("id")
    .where(sql.ref("error"), "is not", null)
    .execute();
  await db.schema.createIndex("idx_audit_log_action").ifNotExists().on("audit_log").columns(["action", "id"]).execute();
}
