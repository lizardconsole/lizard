"use client";

import { request } from "@/lib/request";
import { toast } from "sonner";
import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { Dashboard, DashboardSummary } from "@/lib/types";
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

export function useDashboardPin(dashboardId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (next: boolean) => {
      await request.patch(`/api/dashboards/${dashboardId}/pin`, { pinned: next });
    },
    onMutate: (next) => {
      qc.setQueriesData<DashboardsPage>({ queryKey: useDashboards.key }, (old) =>
        Array.isArray(old?.rows)
          ? { ...old, rows: old.rows.map((d) => (d.id === dashboardId ? { ...d, pinned: next } : d)) }
          : old,
      );
      qc.setQueryData<Dashboard>(["dashboard", dashboardId], (old) => (old ? { ...old, pinned: next } : old));
    },
    onError: (e, next) => toast.error(e instanceof Error ? e.message : next ? "Couldn't pin the dashboard" : "Couldn't unpin the dashboard"),
    onSettled: () => {
      useDashboards.invalidate(qc);
      qc.invalidateQueries({ queryKey: ["dashboard", dashboardId] });
    },
  });
}
