// Pure helpers for real (DB-declared) foreign keys — shared by the browse
// UI's relationship lists (schema/relationships/fk-lists.tsx) and the AI
// planning agent's get_relations tool (app/api/ai/tools/get-relations.ts),
// so both answer "what points at this table" the same way instead of drifting.
import type { ForeignKeyInfo, TableInfo } from "@/lib/types";

export interface IncomingForeignKey {
  fromTable: string;
  fk: ForeignKeyInfo;
}

// A table's own `foreignKeys` only lists what it points *to* (the outgoing/
// child-to-parent direction Postgres/MySQL actually store) — finding what
// points *at* it means scanning every sibling table in the schema for a FK
// whose reference lands here.
export function incomingForeignKeys(table: TableInfo, schemaTables: TableInfo[]): IncomingForeignKey[] {
  return schemaTables
    .filter((t) => t.name !== table.name)
    .flatMap((t) =>
      t.foreignKeys
        .filter((fk) => fk.referencedSchema === table.schema && fk.referencedTable === table.name)
        .map((fk) => ({ fromTable: t.name, fk })),
    );
}
