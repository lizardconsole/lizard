import type { Kysely } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("team_connections")
    .ifNotExists()
    .addColumn("team_id", "text", (c) => c.notNull().references("teams.id").onDelete("cascade"))
    .addColumn("connection_id", "text", (c) => c.notNull().references("connections.id").onDelete("cascade"))
    .addColumn("access", "text", (c) => c.notNull().defaultTo("read"))
    .addPrimaryKeyConstraint("team_connections_pkey", ["team_id", "connection_id"])
    .execute();
  await db.schema.createIndex("idx_team_connections_connection").ifNotExists().on("team_connections").column("connection_id").execute();
}
