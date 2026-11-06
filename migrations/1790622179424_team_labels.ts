import { sql, type Kysely } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("teams")
    .addColumn("label", "text", (c) => c.notNull().defaultTo(""))
    .execute();
  await sql`UPDATE teams SET label = name`.execute(db);
}
