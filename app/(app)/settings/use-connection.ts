"use client";

import type { EnabledOptions } from "@/lib/types/options";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { request } from "@/lib/request";
import type { ConnectionRow } from "./connection-form-state";

const CONNECTION_QUERY_KEY = ["connections", "byId"] as const;

export function useConnection(id: string | undefined, options?: EnabledOptions) {
  return useQuery<ConnectionRow>({
    queryKey: [...CONNECTION_QUERY_KEY, id],
    queryFn: ({ signal }) => request<ConnectionRow>(`/api/settings/connections/${id}`, { signal }),
    enabled: Boolean(id) && (options?.enabled ?? true),
  });
}

useConnection.key = CONNECTION_QUERY_KEY;
useConnection.invalidate = (qc: QueryClient, id?: string) =>
  qc.invalidateQueries({ queryKey: id ? [...CONNECTION_QUERY_KEY, id] : CONNECTION_QUERY_KEY });
