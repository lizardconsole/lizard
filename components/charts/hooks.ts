"use client";

import { usePanelQuery } from "@/lib/dashboard/panel";
import { request } from "@/lib/request";
import { toast } from "sonner";
import { keepPreviousData, queryOptions, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type {
  DashboardDefinition,
  DashboardListFilter,
  DashboardSort,
  DashboardSummary,
  DashboardUserState,
  DashboardView,
  FetchedDashboard,
  WithPermissionSet,
} from "@/lib/types";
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

function withPermissionSet<T extends DashboardUserState>(dashboard: T): WithPermissionSet<T> {
  return { ...dashboard, permissions: new Set(dashboard.permissions) };
}

function selectDashboard(dashboard: DashboardView): FetchedDashboard {
  const panels = dashboard.panels.map((panel) => ({ ...panel, dependsOn: new Set(panel.dependsOn) }));
  return { ...withPermissionSet(dashboard), panels };
}

function selectDashboards({ rows, total }: DashboardsPage) {
  return { rows: rows.map(withPermissionSet), total };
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
  return useQuery({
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
    select: selectDashboards,
    enabled: enabled ?? true,
    placeholderData: keepPreviousData,
  });
}

useDashboards.key = DASHBOARDS_QUERY_KEY;
useDashboards.invalidate = (qc: QueryClient) => qc.invalidateQueries({ queryKey: DASHBOARDS_QUERY_KEY });

interface InvalidateDashboardOptions {
  results?: boolean;
  panels?: string[];
}

export function useDashboard(id: string) {
  return useQuery({
    queryKey: useDashboard.key(id),
    queryFn: ({ signal }) => request<DashboardView>(`/api/dashboards/${id}`, { signal }),
    select: selectDashboard,
  });
}

export namespace useDashboard {
  export function key(id: string) {
    return ["dashboard", id];
  }

  export function update(qc: QueryClient, id: string, change: (dash: DashboardView) => DashboardView): void {
    qc.setQueryData<DashboardView>(key(id), (dash) => dash && change(dash));
  }

  export function definition(id: string) {
    return queryOptions({
      queryKey: [...key(id), "definition"],
      queryFn: async ({ client, signal }) => {
        const definition = await request<DashboardDefinition>(`/api/dashboards/${id}/content`, { signal });
        await client.refetchQueries({ queryKey: key(id), exact: true }, { throwOnError: true });
        return definition;
      },
      staleTime: 0,
    });
  }

  export async function invalidate(
    qc: QueryClient,
    id: string,
    { results = false, panels = [] }: InvalidateDashboardOptions = {},
  ): Promise<void> {
    if (results) {
      void qc.invalidateQueries({ queryKey: ["dashboard-var-options", id] });
      void qc.invalidateQueries({
        predicate: ({ queryKey: [scope, , kind, dashboardId] }) => scope === "panel" && kind === "saved" && dashboardId === id,
      });
    }
    for (const panelId of panels) void usePanelQuery.invalidate(qc, panelId, "saved");
    await qc.invalidateQueries({ queryKey: key(id) });
  }
}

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
      useDashboard.update(qc, dashboardId, (dash) => ({ ...dash, pinned: next }));
    },
    onError: (e, next) =>
      toast.error(e instanceof Error ? e.message : next ? "Couldn't pin the dashboard" : "Couldn't unpin the dashboard"),
    onSettled: () => {
      useDashboards.invalidate(qc);
      void useDashboard.invalidate(qc, dashboardId);
    },
  });
}
