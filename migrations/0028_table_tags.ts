import type { Migration } from "./runner";

export const migration: Migration = {
  id: "0028_table_tags",
  up: () => [
    `ALTER TABLE table_overrides ADD COLUMN tag_ids TEXT`,
    `CREATE INDEX idx_table_overrides_tag_ids ON table_overrides(json_extract(tag_ids, '$'))`,
  ],
};
