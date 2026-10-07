"use client";

import type { QueryClient } from "@tanstack/react-query";
import type { TableTarget } from "./use-schema-param";

export function rowsKeyPrefix({ connection, schema, table }: TableTarget) {
  return ["rows", connection, schema, table] as const;
}

export function invalidateRows(qc: QueryClient, scope: TableTarget) {
  return qc.invalidateQueries({ queryKey: rowsKeyPrefix(scope) });
}

export function invalidateRecord(qc: QueryClient) {
  return qc.invalidateQueries({ queryKey: ["record"] });
}

export interface RecordScope extends TableTarget {
  pk: Record<string, unknown>;
}

export function recordQueryKey({ connection, schema, table, pk }: RecordScope) {
  return ["record", connection, schema, table, JSON.stringify(pk)] as const;
}

export function invalidateRecordEntry(qc: QueryClient, scope: RecordScope) {
  return qc.invalidateQueries({ queryKey: recordQueryKey(scope) });
}

export function invalidateRelated(qc: QueryClient) {
  return qc.invalidateQueries({ queryKey: ["related"] });
}
