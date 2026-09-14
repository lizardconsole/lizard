import type { Migration } from "./runner";

export const migration: Migration = {
  id: "0030_table_override_note",
  up: () => [`ALTER TABLE table_overrides ADD COLUMN note TEXT`],
};
