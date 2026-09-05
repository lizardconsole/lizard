"use client";

// The dashboard list — shared by the /dashboards index page and the
// "Visualize" panel's "add to dashboard" picker. Call sites should never
// hardcode the ["dashboards"] query key directly: use useDashboards.key when
// they need it as a dependency and useDashboards.invalidate(qc) after a
// mutation that adds/renames/deletes a dashboard, so the key only lives here.
import { withParams } from "@/lib/request";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import type { DashboardSummary } from "@/lib/types";
// Shared with the server: the authenticated layout seeds the sidebar's pinned
// page under this same key.
import { DASHBOARDS_QUERY_KEY, dashboardListKey } from "@/lib/query-keys";

export interface UseDashboardsOptions {
  enabled?: boolean;
  // Server-side name search.
  q?: string;
  limit?: number;
  offset?: number;
  // Only the caller's pinned dashboards. Filtered server-side: the sidebar
  // shows at most a handful of pins, and used to fetch every dashboard in
  // order to find them.
  pinnedOnly?: boolean;
}

export interface DashboardsPage {
  rows: DashboardSummary[];
  // Matches before the page limit was applied — what the list is a page *of*,
  // so a truncated list can say so rather than quietly looking complete.
  total: number;
}

export function useDashboards(options?: UseDashboardsOptions) {
  const { enabled, q = "", limit, offset = 0, pinnedOnly = false } = options ?? {};
  return useQuery<DashboardsPage>({
    queryKey: dashboardListKey(q, limit ?? null, pinnedOnly, offset),
    queryFn: async ({ signal }) => {
      const res = await fetch(
        withParams("/api/dashboards", {
          q: q || undefined,
          limit,
          offset: offset || undefined,
          pinned: pinnedOnly ? "1" : undefined,
        }),
        { signal },
      );
      const rows = (await res.json()) as DashboardSummary[];
      const total = Number(res.headers.get("X-Total-Count")) || rows.length;
      return { rows, total };
    },
    enabled,
  });
}

useDashboards.key = DASHBOARDS_QUERY_KEY;
useDashboards.invalidate = (qc: QueryClient) => qc.invalidateQueries({ queryKey: DASHBOARDS_QUERY_KEY });
