import type { QueryResult, QueryResultColumn, TableInfo } from "@/lib/types";
import { effectiveKey } from "@/lib/introspect/heuristics";
import { recordHref } from "@/components/browse/use-schema-param";

export interface ResultSourceTable {
  schema: string | undefined;
  table: string;
}

export function resultSourceTable(result: QueryResult): ResultSourceTable | undefined {
  const withSource = result.columns.find((c) => c.sourceTable);
  return withSource?.sourceTable ? { schema: withSource.sourceSchema, table: withSource.sourceTable } : undefined;
}

export type RowDetailHrefFor = (row: Record<string, unknown>) => string | undefined;

export function rowDetailHrefBuilder(
  connection: string,
  source: ResultSourceTable,
  tableInfo: TableInfo,
  columns: QueryResultColumn[],
): RowDetailHrefFor | undefined {
  const key = effectiveKey(tableInfo);
  if (key.length === 0) return undefined;

  const resultColumnFor = new Map<string, string>();
  for (const c of columns) {
    if (c.sourceTable === source.table && c.sourceSchema === source.schema && c.sourceColumn) {
      resultColumnFor.set(c.sourceColumn, c.name);
    }
  }
  if (!key.every((k) => resultColumnFor.has(k))) return undefined;

  return (row) => {
    const pk: Record<string, unknown> = {};
    for (const k of key) {
      const v = row[resultColumnFor.get(k)!];
      if (v == null) return undefined;
      pk[k] = v;
    }
    return recordHref({ connection, schema: source.schema, table: source.table, params: { pk: JSON.stringify(pk) } });
  };
}
