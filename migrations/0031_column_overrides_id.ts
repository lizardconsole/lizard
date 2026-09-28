import type { Migration } from "./runner";
import { UUID_V7_SQL } from "@/lib/uuid";

export const migration: Migration = {
  id: "0031_column_overrides_id",
  up: () => [
    `DROP TABLE IF EXISTS column_overrides`,
    `CREATE TABLE column_overrides (
      id TEXT PRIMARY KEY DEFAULT (${UUID_V7_SQL}),
      connection_id TEXT NOT NULL,
      schema_name TEXT NOT NULL,
      table_name TEXT NOT NULL,
      column_name TEXT NOT NULL,
      label TEXT,
      widget TEXT,
      hidden INTEGER NOT NULL DEFAULT 0,
      readonly INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER,
      help TEXT,
      redacted INTEGER NOT NULL DEFAULT 0,
      options TEXT,
      hidden_in_grid INTEGER NOT NULL DEFAULT 0,
      show_on_card INTEGER NOT NULL DEFAULT 0,
      extra TEXT
    )`,
  ],
};
