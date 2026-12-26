import type { CheckConstraintInfo, ColumnInfo, IndexInfo, Relation, RelationEnd, TableShape } from "@/lib/types";

export interface ColumnDetailsInput {
  table: TableShape;
  schema: string | null;
  column: string;
  connectionId: string;
  relations: Relation[];
}

export interface ColumnDetails {
  primaryKey: string[] | null;
  uniqueConstraints: string[][];
  checks: CheckConstraintInfo[];
  indexes: IndexInfo[];
  outgoing: Relation[];
  incoming: Relation[];
}

function mentionsColumn(check: CheckConstraintInfo, column: string): boolean {
  return check.inColumn === column || check.expression.split(/\W+/).includes(column);
}

export function describeColumn(input: ColumnDetailsInput): ColumnDetails {
  const { table, schema, column, connectionId, relations } = input;
  const touches = (end: RelationEnd) =>
    end.connectionId === connectionId && end.schema === schema && end.table === table.name && end.columns.includes(column);
  return {
    primaryKey: table.primaryKey.includes(column) ? table.primaryKey : null,
    uniqueConstraints: table.uniqueConstraints.filter((columns) => columns.includes(column)),
    checks: table.checkConstraints.filter((check) => mentionsColumn(check, column)),
    indexes: table.indexes.filter((index) => index.columns.includes(column)),
    outgoing: relations.filter((r) => touches(r.from)),
    incoming: relations.filter((r) => touches(r.to) && !touches(r.from)),
  };
}

const VALUE_LIST_TYPE = /^(enum|set)\s*\(/i;

export function shortType(col: Pick<ColumnInfo, "dataType" | "udtName">): string {
  if (col.dataType === "USER-DEFINED") return col.udtName;
  const listType = VALUE_LIST_TYPE.exec(col.dataType);
  if (listType) return listType[1]!.toLowerCase();
  return col.dataType;
}
