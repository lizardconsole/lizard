import type { Migration } from "./runner";

// The connection-scoped sibling of user_prefs (migrations/0024) — a generic
// per-user, per-connection preference store, split into its own table rather
// than an optional connection_id on user_prefs, so connection_id here is
// always a real value with no NULL/empty-string sentinel to reason about.
// One JSON value per (user, connection, key). FK added in
// migrations/0026_connection_fk_enforcement.ts, alongside every other
// connection-scoped table.
export const migration: Migration = {
  id: "0025_user_conn_prefs",
  up: () => `
    CREATE TABLE IF NOT EXISTS user_conn_prefs (
      user_id TEXT NOT NULL,
      connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      value TEXT NOT NULL DEFAULT '{}',
      PRIMARY KEY (user_id, connection_id, key)
    );
  `,
};
