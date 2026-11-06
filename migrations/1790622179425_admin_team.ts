import { sql, type Kysely } from "kysely";
import { v7 } from "@/lib/uuid";

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`INSERT INTO teams (id, name, label) VALUES (${v7()}, 'admin', 'Admin') ON CONFLICT DO NOTHING`.execute(db);
}
