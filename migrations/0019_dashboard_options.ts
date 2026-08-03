import type { Migration } from "./runner";

// Per-dashboard settings live in one JSON `options` column rather than a
// column per toggle.
//
// The reason is churn: every future dashboard-level setting would otherwise
// be its own ALTER TABLE and its own migration, on a table that gains a row
// per saved result. `connections.options` already sets this precedent.
//
// Settings that get *queried* still deserve real columns — owner_id, shared
// and tags are all filtered on in listDashboards, which is why they stayed
// where they are. `options` is for the ones only ever read back with the row
// they belong to, starting with showDatetime.
export const migration: Migration = {
  id: "0019_dashboard_options",
  up: () => `ALTER TABLE dashboards ADD COLUMN options TEXT`,
};
