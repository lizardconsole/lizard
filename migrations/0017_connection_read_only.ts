import type { Migration } from "./runner";

// Adds `read_only` flag to connections, decoupling read-only enforcement
// from whether a separate write_user is configured.
export const migration: Migration = {
  id: "0017_connection_read_only",
  up: () => `ALTER TABLE connections ADD COLUMN read_only INTEGER NOT NULL DEFAULT 0`,
};
