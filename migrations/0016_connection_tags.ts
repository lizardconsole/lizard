import type { Migration } from "./runner";

export const migration: Migration = {
  id: "0016_connection_tags",
  up: () => [
    `ALTER TABLE connections ADD COLUMN tags TEXT`,
    `CREATE INDEX IF NOT EXISTS idx_connections_tags ON connections(json_extract(tags, '$'))`,
  ],
};
