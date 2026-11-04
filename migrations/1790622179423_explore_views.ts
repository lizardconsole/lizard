import type { Kysely } from "kysely";
import { createdAt, flag } from "./columns";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("explore_views")
    .ifNotExists()
    .addColumn("id", "text", (c) => c.primaryKey())
    .addColumn("owner_id", "text", (c) => c.notNull())
    .addColumn("shared", "integer", flag(0))
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("spec", "text", (c) => c.notNull())
    .addColumn("created_at", "text", createdAt)
    .addColumn("updated_at", "text", createdAt)
    .execute();
  await db.schema.createIndex("idx_explore_views_visibility").ifNotExists().on("explore_views").columns(["shared", "owner_id"]).execute();
  await db.schema
    .createTable("explore_view_pins")
    .ifNotExists()
    .addColumn("user_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
    .addColumn("view_id", "text", (c) => c.notNull().references("explore_views.id").onDelete("cascade"))
    .addColumn("created_at", "text", createdAt)
    .addPrimaryKeyConstraint("explore_view_pins_pkey", ["user_id", "view_id"])
    .execute();
  await db.schema
    .createTable("explore_view_tags")
    .ifNotExists()
    .addColumn("view_id", "text", (c) => c.notNull().references("explore_views.id").onDelete("cascade"))
    .addColumn("tag_id", "integer", (c) => c.notNull().references("tags.id").onDelete("cascade"))
    .addPrimaryKeyConstraint("explore_view_tags_pkey", ["view_id", "tag_id"])
    .execute();
  await db.schema.createIndex("idx_explore_view_tags_tag").ifNotExists().on("explore_view_tags").column("tag_id").execute();
}
