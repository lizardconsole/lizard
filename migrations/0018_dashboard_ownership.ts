import type { Migration } from "./runner";

// Dashboards absorb saved queries, so they need the owner/shared model
// saved queries and saved views already had — a page saved from Explore is
// someone's, and has to be shareable the same way.
//
// Saved queries are gone entirely — their table was removed from 0001_init
// and the 0013 scoping migration deleted, rather than dropped here at
// runtime. This is pre-release, so the schema is edited as if it had always
// looked this way instead of accumulating undo steps.
//
// Panel specs (panels.chart_spec, JSON) change shape in the same release:
// ChartSpec becomes BlockSpec, with the query nested under `query` and the
// rendering under a discriminated `view`. Existing rows are cleared rather
// than converted, for the same reason.
export const migration: Migration = {
  id: "0018_dashboard_ownership",
  up: () => [
    `ALTER TABLE dashboards ADD COLUMN owner_id TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE dashboards ADD COLUMN shared INTEGER NOT NULL DEFAULT 1`,
    `CREATE INDEX idx_dashboards_visibility ON dashboards (shared, owner_id)`,
  ],
};
