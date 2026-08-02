import type { Migration } from "./runner";

// Dashboards absorb saved queries, so they need the owner/shared/tags model
// saved queries and saved views already had — a page saved from Explore is
// someone's, and has to be shareable and taggable the same way.
//
// The tags index mirrors idx_connections_tags (0016). Worth knowing what it
// does and doesn't cover: json_extract(tags, '$') indexes the array as a
// whole, so it serves lookups against a complete tag set, not membership of
// one tag — `EXISTS (SELECT 1 FROM json_each(tags) WHERE value = ?)` still
// visits every row, because json_each is a table-valued function and SQLite
// can't index through it. Making per-tag filtering an index seek would take a
// companion (dashboard_id, tag) table; that's worth doing if tag filtering
// ever gets hot, and isn't at this table's size.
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
    `ALTER TABLE dashboards ADD COLUMN tags TEXT`,
    `CREATE INDEX idx_dashboards_tags ON dashboards(json_extract(tags, '$'))`,
    // Visibility is filtered on every list read (shared, or your own).
    `CREATE INDEX idx_dashboards_visibility ON dashboards (shared, owner_id)`,
    `DELETE FROM panels`,
  ],
};
