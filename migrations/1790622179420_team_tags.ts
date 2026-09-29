import type { Kysely } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("team_tags")
    .ifNotExists()
    .addColumn("team_id", "text", (c) => c.notNull().references("teams.id").onDelete("cascade"))
    .addColumn("tag_id", "integer", (c) => c.notNull().references("tags.id").onDelete("cascade"))
    .addPrimaryKeyConstraint("team_tags_pkey", ["team_id", "tag_id"])
    .execute();
  await db.schema.createIndex("idx_team_tags_tag").ifNotExists().on("team_tags").column("tag_id").execute();
}
