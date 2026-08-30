import type { Migration } from "./runner";

export const migration: Migration = {
  id: "0027_tags",
  up: () => [
    `CREATE TABLE tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE
    )`,
    `CREATE TABLE connection_tags (
      connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
      tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      PRIMARY KEY (connection_id, tag_id)
    )`,
    `CREATE INDEX idx_connection_tags_tag ON connection_tags(tag_id)`,
    `CREATE TABLE dashboard_tags (
      dashboard_id TEXT NOT NULL REFERENCES dashboards(id) ON DELETE CASCADE,
      tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      PRIMARY KEY (dashboard_id, tag_id)
    )`,
    `CREATE INDEX idx_dashboard_tags_tag ON dashboard_tags(tag_id)`,
    `CREATE TABLE team_tags (
      team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
      tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      PRIMARY KEY (team_id, tag_id)
    )`,
    `CREATE INDEX idx_team_tags_tag ON team_tags(tag_id)`,
  ],
};
