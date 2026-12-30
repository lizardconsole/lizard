import { type Kysely } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable("audit_log").addColumn("app_id", "text").execute();
  await db.schema.alterTable("users").addColumn("last_sign_in_at", "text").execute();
}
