import type { Migration } from "./runner";

// Opt-in date-range picker per page — see Dashboard.showDatetime. Off by
// default: pages are generic now, and most hold one saved result with no time
// dimension, so an always-on range control does nothing on the majority.
//
// Its own migration rather than an edit to 0018, deliberately. 0018 had
// already been applied to running databases, and the runner skips anything
// recorded in schema_migrations — so editing it added the column on fresh
// installs only, and left every existing database without it. The symptom was
// remote from the cause: writes to dashboards failed on "no such column",
// which surfaced as variables silently refusing to save. Once a migration has
// shipped anywhere, changing the schema means a new one.
export const migration: Migration = {
  id: "0019_dashboard_show_datetime",
  up: () => `ALTER TABLE dashboards ADD COLUMN show_datetime INTEGER NOT NULL DEFAULT 0`,
};
