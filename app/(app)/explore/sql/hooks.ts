"use client";

import type { QueryResult, QueryResultColumn } from "@/lib/types";
import type { CatalogTable } from "@/lib/types/table";
import { useSchemaMeta } from "@/components/browse/use-table-meta";
import { isKanbanGroupable } from "@/lib/introspect/heuristics";

const BOOLEAN_TYPE = "boolean";

function isGroupableColumn(column: QueryResultColumn, tables: CatalogTable[]): boolean {
  if (column.type === BOOLEAN_TYPE) return true;
  if (!column.sourceTable || !column.sourceColumn) return false;
  const source = tables.find((t) => t.name === column.sourceTable)?.columns.find((c) => c.name === column.sourceColumn);
  if (!source) return false;
  return isKanbanGroupable(source.widget, source.options);
}

export function useKanbanColumns(connection: string | undefined, result: QueryResult | null): string[] {
  const traced = result?.columns.find((c) => c.sourceTable);
  const { schemaMeta } = useSchemaMeta(traced ? connection : undefined, traced?.sourceSchema ?? null);
  if (!result) return [];
  const tables = schemaMeta?.tables ?? [];
  return result.columns.filter((c) => isGroupableColumn(c, tables)).map((c) => c.name);
}
