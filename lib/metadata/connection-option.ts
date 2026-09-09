import type { ConnectionPickerRow } from "@/lib/metadata/store";
import type { DbEngine } from "@/lib/types";

export interface ConnectionOption {
  id: string;
  name: string;
  label: string;
  engine: DbEngine;
  database: string;
  tags: string[];

  canWrite: boolean;
}

export function toConnectionOption(row: ConnectionPickerRow, actorCanWrite: boolean): ConnectionOption {
  return {
    id: row.id,
    name: row.name,
    label: row.label,
    engine: row.engine,
    database: row.database,
    tags: row.tags,
    canWrite: !row.readOnly && actorCanWrite,
  };
}
