import type { Kysely } from "kysely";
import { createdAt } from "./columns";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("user_identities")
    .ifNotExists()
    .addColumn("issuer", "text", (c) => c.notNull())
    .addColumn("subject", "text", (c) => c.notNull())
    .addColumn("user_id", "text", (c) => c.notNull().references("users.id").onDelete("cascade"))
    .addColumn("created_at", "text", createdAt)
    .addPrimaryKeyConstraint("user_identities_pkey", ["issuer", "subject"])
    .execute();
  await db.schema.createIndex("idx_user_identities_user").ifNotExists().on("user_identities").column("user_id").execute();
}
