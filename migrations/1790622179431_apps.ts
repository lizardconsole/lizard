import type { Kysely } from "kysely";
import { createdAt } from "./columns";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("apps")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("user_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
    .addColumn("role", "text", (c) => c.notNull().defaultTo("reader"))
    .addColumn("created_at", "text", createdAt)
    .execute();
  await db.schema.createIndex("idx_apps_user").ifNotExists().on("apps").column("user_id").execute();

  await db.schema
    .createTable("app_connections")
    .ifNotExists()
    .addColumn("app_id", "text", (c) => c.notNull().references("apps.id").onDelete("cascade"))
    .addColumn("connection_id", "text", (c) => c.notNull().references("connections.id").onDelete("cascade"))
    .addPrimaryKeyConstraint("app_connections_pkey", ["app_id", "connection_id"])
    .execute();
  await db.schema.createIndex("idx_app_connections_connection").ifNotExists().on("app_connections").column("connection_id").execute();

  await db.schema
    .createTable("app_keys")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("app_id", "text", (c) => c.notNull().references("apps.id").onDelete("cascade"))
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("key_hash", "text", (c) => c.notNull().unique())
    .addColumn("key_hint", "text", (c) => c.notNull())
    .addColumn("expires_at", "text", (c) => c.notNull())
    .addColumn("last_used_at", "text")
    .addColumn("created_at", "text", createdAt)
    .execute();
  await db.schema.createIndex("idx_app_keys_app").ifNotExists().on("app_keys").column("app_id").execute();
  await db.schema.createIndex("idx_app_keys_expires").ifNotExists().on("app_keys").column("expires_at").execute();
}
