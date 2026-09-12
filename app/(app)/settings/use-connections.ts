"use client";

// The connection list — shared by the connections tab, the connection
// create/edit form, and the users tab's grant editor. Call sites should
// never hardcode the ["connections"] query key directly: use
// useConnections.invalidate(qc) after a mutation that adds/edits/deletes/
// disables a connection, so the key only lives here.
//
// Always a bounded page, never the whole registry: with a database per
// microservice that runs to thousands of rows, and no screen here renders
// more than a page of them. `total` comes back alongside so a truncated list
// can say so rather than quietly looking complete.
import { useQuery, type QueryClient } from "@tanstack/react-query";
import type { ConnectionRow } from "./connection-form-state";
import { config } from "@/config/client";
import { request } from "@/lib/request";

const CONNECTIONS_QUERY_KEY = ["connections"] as const;

export interface ConnectionsPage {
  rows: ConnectionRow[];
  // Matches before the page limit was applied — what the list is a page *of*.
  total: number;
}

export interface UseConnectionsOptions {
  enabled?: boolean;
  // Server-side search over name and database. Empty lists the first page.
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
    enabled,
  });
}

useConnections.key = CONNECTIONS_QUERY_KEY;
useConnections.invalidate = (qc: QueryClient) => qc.invalidateQueries({ queryKey: CONNECTIONS_QUERY_KEY });
