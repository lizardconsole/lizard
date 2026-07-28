import type { Migration } from "./runner";

// Explicit per-column opt-in for kanban/gallery card fields (customize page).
// Shown in the column's existing sortOrder; CardFields falls back to its old
// "first 4 non-hidden columns" heuristic when no column in a table has this set.
export const migration: Migration = {
  id: "0012_card_fields",
  up: () => [`ALTER TABLE column_overrides ADD COLUMN show_on_card INTEGER NOT NULL DEFAULT 0`],
};
