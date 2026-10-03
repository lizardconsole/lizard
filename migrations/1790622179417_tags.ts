import { sql, type Kysely } from "kysely";
import { serialKey } from "./columns";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("tags")
    .ifNotExists()
    .addColumn("id", "integer", serialKey)
    .addColumn("name", "text", (c) => c.notNull())
    .execute();
  await db.schema
    .createIndex("idx_tags_name")
    .ifNotExists()
    .on("tags")
    .unique()
    .column(sql`lower(name)`)
    .execute();
}
