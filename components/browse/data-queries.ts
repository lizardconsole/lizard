"use client";

import type { QueryClient } from "@tanstack/react-query";

export interface RowsScope {
  connection: string;
  schema: string | undefined;
  table: string;
}

export function rowsKeyPrefix({ connection, schema, table }: RowsScope) {
  return ["rows", connection, schema, table] as const;
}

export function invalidateRows(qc: QueryClient, scope: RowsScope) {
  return qc.invalidateQueries({ queryKey: rowsKeyPrefix(scope) });
}

export function invalidateRecord(qc: QueryClient) {
  return qc.invalidateQueries({ queryKey: ["record"] });
}

export interface RecordScope extends RowsScope {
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
