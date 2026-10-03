import type { Kysely } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("dashboard_teams")
    .ifNotExists()
    .addColumn("dashboard_id", "text", (c) => c.notNull().references("dashboards.id").onDelete("cascade"))
    .addColumn("team_id", "text", (c) => c.notNull().references("teams.id").onDelete("cascade"))
    .addPrimaryKeyConstraint("dashboard_teams_pkey", ["dashboard_id", "team_id"])
    .execute();
  await db.schema.createIndex("idx_dashboard_teams_team").ifNotExists().on("dashboard_teams").column("team_id").execute();
}
