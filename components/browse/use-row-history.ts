"use client";

import { useQuery, type QueryClient } from "@tanstack/react-query";
import { request } from "@/lib/request";
import { dataApiUrl } from "./data-api";
import type { HistoryRow } from "@/lib/types";

export interface RowHistoryParams {
  connection: string;
  schema: string | undefined;
  table: string;
  pk: Record<string, unknown>;
}

interface RevisionsResponse {
  revisions: HistoryRow[];
}

export function rowHistoryKey({ connection, schema, table, pk }: RowHistoryParams) {
  return ["row-history", connection, schema, table, pk] as const;
}

export function fetchRowHistory(params: RowHistoryParams, { signal }: { signal: AbortSignal }): Promise<HistoryRow[]> {
  const { connection, schema, table, pk } = params;
  return request<RevisionsResponse>(dataApiUrl({ connection, table, schema, path: "history", params: { pk: JSON.stringify(pk) } }), {
    signal,
  }).then((r) => r.revisions);
}

export function useRowHistory(params: RowHistoryParams, enabled = true) {
  return useQuery({
    queryKey: rowHistoryKey(params),
    queryFn: ({ signal }) => fetchRowHistory(params, { signal }),
    enabled,
  });
}

useRowHistory.invalidate = (qc: QueryClient, params: RowHistoryParams) => qc.invalidateQueries({ queryKey: rowHistoryKey(params) });
