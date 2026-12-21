"use client";

import { request } from "@/lib/request";
import { toast } from "sonner";
import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { Dashboard, DashboardListFilter, DashboardSort, DashboardSummary } from "@/lib/types";
import { DASHBOARDS_QUERY_KEY, dashboardListKey } from "@/lib/query-keys";
import { usePref } from "@/hooks/pref";
import { search } from "@/lib/query-string";
import { DASHBOARDS_FILTER_PREF_KEY } from "@/components/sidebar/pref-keys";

const NO_DASHBOARD_FILTER: DashboardListFilter = {};

export function useDashboardsFilterPref() {
  return usePref<DashboardListFilter>(DASHBOARDS_FILTER_PREF_KEY, NO_DASHBOARD_FILTER);
}

export function useDashboardsHref(): string {
  const [{ owner, audience, connection }] = useDashboardsFilterPref();
  return `/dashboards${search({ owner, audience, connection })}`;
}

export interface UseDashboardsOptions {
  enabled?: boolean;
  q?: string;
  tags?: string[];
  owner?: string;
  audience?: string;
  connection?: string;
  sort?: DashboardSort;
  limit?: number;
  offset?: number;
  pinnedOnly?: boolean;
}

export interface DashboardsPage {
  rows: DashboardSummary[];
  total: number;
}

export function useDashboards(options?: UseDashboardsOptions) {
  const {
    enabled,
    q = "",
    tags = [],
    owner = "",
    audience = "",
    connection = "",
    sort,
    limit,
    offset = 0,
    pinnedOnly = false,
  } = options ?? {};
  return useQuery<DashboardsPage>({
    queryKey: dashboardListKey(q, limit ?? null, pinnedOnly, offset, tags, owner, audience, connection, sort),
    queryFn: ({ signal }) =>
      request.page<DashboardSummary>("/api/dashboards", {
        params: {
          q: q || undefined,
          tags: tags.length ? tags : undefined,
          owner: owner || undefined,
          audience: audience || undefined,
          connection: connection || undefined,
          sort,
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
        Array.isArray(old?.rows) ? { ...old, rows: old.rows.map((d) => (d.id === dashboardId ? { ...d, pinned: next } : d)) } : old,
      );
      qc.setQueryData<Dashboard>(["dashboard", dashboardId], (old) => (old ? { ...old, pinned: next } : old));
    },
    onError: (e, next) =>
      toast.error(e instanceof Error ? e.message : next ? "Couldn't pin the dashboard" : "Couldn't unpin the dashboard"),
    onSettled: () => {
      useDashboards.invalidate(qc);
      qc.invalidateQueries({ queryKey: ["dashboard", dashboardId] });
    },
  });
}
