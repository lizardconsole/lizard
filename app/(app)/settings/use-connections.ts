"use client";

import { useQuery, type QueryClient } from "@tanstack/react-query";
import type { ConnectionRow } from "./connection-form-state";
import { config } from "@/config/client";
import { request } from "@/lib/request";

const CONNECTIONS_QUERY_KEY = ["connections"] as const;

export interface ConnectionsPage {
  rows: ConnectionRow[];
  total: number;
}

export interface UseConnectionsOptions {
  enabled?: boolean;
  q?: string;
  tags?: string[];
  limit?: number;
  offset?: number;
}

export function useConnections(options?: UseConnectionsOptions) {
  const { enabled, q = "", tags = [], limit = config.DEFAULT_PAGE_SIZE, offset = 0 } = options ?? {};
  return useQuery<ConnectionsPage>({
    queryKey: [...CONNECTIONS_QUERY_KEY, q, tags, limit, offset],
    queryFn: ({ signal }) =>
      request.page<ConnectionRow>("/api/settings/connections", {
        params: { q, tags, limit, offset },
        signal,
      }),
    enabled: enabled ?? true,
  });
}

useConnections.key = CONNECTIONS_QUERY_KEY;
useConnections.invalidate = (qc: QueryClient) => qc.invalidateQueries({ queryKey: CONNECTIONS_QUERY_KEY });
