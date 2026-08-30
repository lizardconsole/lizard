import type { Migration } from "./runner";

export const migration: Migration = {
  id: "0026_connection_description",
  up: () => [`ALTER TABLE connections ADD COLUMN description TEXT`],
};
