import type { Migration } from "./runner";

export const migration: Migration = {
  id: "0029_connection_label",
  up: () => [`ALTER TABLE connections ADD COLUMN label TEXT`],
};
