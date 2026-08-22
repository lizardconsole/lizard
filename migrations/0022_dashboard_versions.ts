import type { Migration } from "./runner";

// One row per Save while editing a dashboard — snapshot is a DashboardExport
// (lib/dashboard-export.ts), the same portable shape the JSON-export feature
// already produces, so restoring a version is exactly the JSON-import flow
// with the JSON already on hand instead of pasted in.
//
// Capped per dashboard rather than aged out — mirrors audit_log's retention
// (migrations/0001_init.ts, 0014_audit_retention.ts) in spirit (a hard row
// cap keyed off the autoincrement id, since "oldest" is just "lowest id"),
// but simpler: no read/write age tiers, just "keep the last 100."
export const migration: Migration = {
  id: "0022_dashboard_versions",
  up: () => [
    `CREATE TABLE dashboard_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dashboard_id TEXT NOT NULL REFERENCES dashboards(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_by TEXT,
      snapshot TEXT NOT NULL
    )`,
    `CREATE INDEX idx_dashboard_versions_dashboard ON dashboard_versions(dashboard_id, id)`,
  ],
};
