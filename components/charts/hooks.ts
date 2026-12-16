"use client";

import { request } from "@/lib/request";
import { keepPreviousData, useQuery, type QueryClient } from "@tanstack/react-query";
import type { DashboardSummary } from "@/lib/types";
import { DASHBOARDS_QUERY_KEY, dashboardListKey } from "@/lib/query-keys";

export interface UseDashboardsOptions {
  enabled?: boolean;
  q?: string;
  tags?: string[];
  owner?: string;
  limit?: number;
  offset?: number;
  pinnedOnly?: boolean;
}

export interface DashboardsPage {
  rows: DashboardSummary[];
  total: number;
}

export function useDashboards(options?: UseDashboardsOptions) {
  const { enabled, q = "", tags = [], owner = "", limit, offset = 0, pinnedOnly = false } = options ?? {};
  return useQuery<DashboardsPage>({
    queryKey: dashboardListKey(q, limit ?? null, pinnedOnly, offset, tags, owner),
    queryFn: ({ signal }) =>
      request.page<DashboardSummary>("/api/dashboards", {
        params: {
          q: q || undefined,
          tags: tags.length ? tags : undefined,
          owner: owner || undefined,
          limit,
          offset: offset || undefined,
          pinned: pinnedOnly ? "1" : undefined,
        },
        signal,
      }),
    enabled: enabled ?? true,
    placeholderData: keepPreviousData,
  });
}

useDashboards.key = DASHBOARDS_QUERY_KEY;
useDashboards.invalidate = (qc: QueryClient) => qc.invalidateQueries({ queryKey: DASHBOARDS_QUERY_KEY });
