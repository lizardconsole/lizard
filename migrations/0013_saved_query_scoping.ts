import type { Migration } from "./runner";

// Saved queries (Explore) were global to every user with no owner at all —
// bringing them in line with saved_views' owner + shared model, plus
// freeform tags for grouping now that a cross-connection query has no
// natural home the way a per-table saved view does, and a per-user pin
// table (mirrors dashboard_pins) for sidebar quick-access.
export const migration: Migration = {
  id: "0013_saved_query_scoping",
  up: () => [
    `ALTER TABLE saved_queries ADD COLUMN owner_id TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE saved_queries ADD COLUMN shared INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE saved_queries ADD COLUMN tags TEXT`,
    `CREATE TABLE IF NOT EXISTS saved_query_pins (
      user_id TEXT NOT NULL REFERENCES users(id),
      saved_query_id TEXT NOT NULL REFERENCES saved_queries(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, saved_query_id)
    )`,
  ],
};
