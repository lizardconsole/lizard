import type { Migration } from "./runner";

export const migration: Migration = {
  id: "0021_teams",
  up: () => [
    `CREATE TABLE teams (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      tags TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    // Same shape as idx_connections_tags (0016) / idx_dashboards_tags (0018).
    `CREATE INDEX idx_teams_tags ON teams(json_extract(tags, '$'))`,
    // role: 'member' | 'manager' — a manager runs the team's own day-to-day
    // roster/grants without a global admin in the loop for every change (see
    // requireTeamManager in lib/auth/session.ts). Creating/renaming/deleting
    // the team itself stays admin-only regardless of this role.
    `CREATE TABLE team_members (
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'member',
      PRIMARY KEY (team_id, user_id)
    )`,
    `CREATE INDEX idx_team_members_user ON team_members(user_id)`,
    `CREATE TABLE team_connections (
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
      access TEXT NOT NULL DEFAULT 'read',
      PRIMARY KEY (team_id, connection_id)
    )`,
    `CREATE INDEX idx_team_connections_connection ON team_connections(connection_id)`,
    `CREATE TABLE dashboard_teams (
      dashboard_id TEXT NOT NULL REFERENCES dashboards(id) ON DELETE CASCADE,
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      PRIMARY KEY (dashboard_id, team_id)
    )`,
    `CREATE INDEX idx_dashboard_teams_team ON dashboard_teams(team_id)`,
  ],
};
