import type { CheckConstraintInfo, ColumnInfo, ForeignKeyInfo, IndexInfo, TableInfo, VirtualFk } from "@/lib/types";
import { incomingForeignKeys, type IncomingForeignKey } from "./foreign-keys";
import { incomingVirtualForeignKeys, vfkMatchesSource, type IncomingVirtualFk } from "./virtual-fk";

export interface ColumnDetailsInput {
  table: TableInfo;
  column: string;
  connectionId: string;
  schemaTables: TableInfo[];
  virtualFks: VirtualFk[];
}

export interface ColumnDetails {
  primaryKey: string[] | null;
  uniqueConstraints: string[][];
  checks: CheckConstraintInfo[];
  indexes: IndexInfo[];
  outgoingFks: ForeignKeyInfo[];
  incomingFks: IncomingForeignKey[];
  outgoingVirtualFks: VirtualFk[];
  incomingVirtualFks: IncomingVirtualFk[];
}

function mentionsColumn(check: CheckConstraintInfo, column: string): boolean {
  return check.inColumn === column || check.expression.split(/\W+/).includes(column);
}

export function describeColumn(input: ColumnDetailsInput): ColumnDetails {
  const { table, column, connectionId, schemaTables, virtualFks } = input;
  return {
    primaryKey: table.primaryKey.includes(column) ? table.primaryKey : null,
    uniqueConstraints: table.uniqueConstraints.filter((columns) => columns.includes(column)),
    checks: table.checkConstraints.filter((check) => mentionsColumn(check, column)),
    indexes: table.indexes.filter((index) => index.columns.includes(column)),
    outgoingFks: table.foreignKeys.filter((fk) => fk.columns.includes(column)),
    incomingFks: incomingForeignKeys(table, schemaTables).filter(({ fk }) => fk.referencedColumns.includes(column)),
    outgoingVirtualFks: virtualFks
      .filter((vfk) => vfkMatchesSource(vfk, connectionId, table.schema, table.name))
      .filter((vfk) => vfk.pairs.some((pair) => pair.from === column)),
    incomingVirtualFks: incomingVirtualForeignKeys(virtualFks, connectionId, table.schema, table.name, schemaTables).filter(({ vfk }) =>
      vfk.pairs.some((pair) => pair.to === column),
    ),
  };
}

const VALUE_LIST_TYPE = /^(enum|set)\s*\(/i;

export function shortType(col: ColumnInfo): string {
  if (col.dataType === "USER-DEFINED") return col.udtName;
  const listType = VALUE_LIST_TYPE.exec(col.dataType);
  if (listType) return listType[1]!.toLowerCase();
  return col.dataType;
}
