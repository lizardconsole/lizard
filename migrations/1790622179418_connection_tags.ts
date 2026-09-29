import type { Kysely } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("connection_tags")
    .ifNotExists()
    .addColumn("connection_id", "text", (c) => c.notNull().references("connections.id").onDelete("cascade"))
    .addColumn("tag_id", "integer", (c) => c.notNull().references("tags.id").onDelete("cascade"))
    .addPrimaryKeyConstraint("connection_tags_pkey", ["connection_id", "tag_id"])
    .execute();
  await db.schema.createIndex("idx_connection_tags_tag").ifNotExists().on("connection_tags").column("tag_id").execute();
}
