import type { Migration } from "./runner";
import { UUID_V7_SQL } from "@/lib/uuid";

export const migration: Migration = {
  id: "1790256273664_histories",
  up: () => [
    `CREATE TABLE histories (
      id TEXT PRIMARY KEY DEFAULT (${UUID_V7_SQL}),
      connection_id TEXT NOT NULL,
      "schema" TEXT NOT NULL,
      "table" TEXT NOT NULL,
      pk TEXT NOT NULL,
      revision INTEGER NOT NULL,
      action TEXT NOT NULL,
      data TEXT,
      actor TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE INDEX idx_histories_table ON histories(connection_id, "schema", "table", id)`,
    `CREATE INDEX idx_histories_row ON histories(connection_id, "schema", "table", pk, revision)`,
    `CREATE INDEX idx_histories_actor ON histories(actor, id)`,
  ],
};
