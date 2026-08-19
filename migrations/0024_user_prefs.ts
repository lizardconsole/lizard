import type { Migration } from "./runner";

// Generic per-user preference store for settings that aren't scoped to a
// connection or a table/column (see migrations/0025_user_conn_prefs.ts for
// the connection-scoped case, and migrations/0004_user_table_prefs.ts /
// 0001_init.ts's user_column_prefs for table/column ones — this is
// deliberately not a replacement for any of those: folding per-table/
// per-column prefs in here would mean reading/writing a whole user's row
// just to change one table's settings). One JSON value per (user, key), e.g.
// the Ask AI page's selected connection scope.
export const migration: Migration = {
  id: "0024_user_prefs",
  up: () => `
    CREATE TABLE IF NOT EXISTS user_prefs (
      user_id TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL DEFAULT '{}',
      PRIMARY KEY (user_id, key)
    );
  `,
};
