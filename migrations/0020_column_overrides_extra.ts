import type { Migration } from "./runner";

// A JSON bag for column-override facts that don't deserve their own column —
// starting with `virtual: true`, which marks a Mongo nested-path column
// promoted via column-overrides-editor.tsx's "Add column" (see
// useTableMeta.tsx's buildTableMeta). Explicit rather than inferring
// "promoted" from the column name containing a "." — that would also be
// true of any ordinary column that happens to be named with a dot, and
// conflates "this is a nested path" with "this override exists specifically
// to invent a column," which are related but not the same fact.
export const migration: Migration = {
  id: "0020_column_overrides_extra",
  up: () => `ALTER TABLE column_overrides ADD COLUMN extra TEXT`,
};
