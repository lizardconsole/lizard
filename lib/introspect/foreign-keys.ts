import type { ForeignKeyInfo, TableInfo } from "@/lib/types";

export interface IncomingForeignKey {
  fromTable: string;
  fk: ForeignKeyInfo;
}

export function incomingForeignKeys(schema: string | null, table: TableInfo, schemaTables: TableInfo[]): IncomingForeignKey[] {
  return schemaTables
    .filter((t) => t.name !== table.name)
    .flatMap((t) =>
      t.foreignKeys
        .filter((fk) => fk.referencedSchema === schema && fk.referencedTable === table.name)
        .map((fk) => ({ fromTable: t.name, fk })),
    );
}
