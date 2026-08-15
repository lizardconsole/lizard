"use client";

// The dashboard list — shared by the /dashboards index page and the
// "Visualize" panel's "add to dashboard" picker. Call sites should never
// hardcode the ["dashboards"] query key directly: use useDashboards.key when
// they need it as a dependency and useDashboards.invalidate(qc) after a
// mutation that adds/renames/deletes a dashboard, so the key only lives here.
import { useQuery, type QueryClient } from "@tanstack/react-query";
import type { Dashboard } from "@/lib/types";
// Shared with the server: the authenticated layout seeds the sidebar's pinned
// page under this same key.
import { DASHBOARDS_QUERY_KEY, dashboardListKey } from "@/lib/query-keys";

export interface UseDashboardsOptions {
  enabled?: boolean;
  // Server-side name search.
  q?: string;
  limit?: number;
  // Only the caller's pinned dashboards. Filtered server-side: the sidebar
  // shows at most a handful of pins, and used to fetch every dashboard in
  // order to find them.
  pinnedOnly?: boolean;
}

export function useDashboards(options?: UseDashboardsOptions) {
  const { enabled, q = "", limit, pinnedOnly = false } = options ?? {};
  return useQuery<Dashboard[]>({
    queryKey: dashboardListKey(q, limit ?? null, pinnedOnly),
    queryFn: async () => {
      const params = new URLSearchParams();
      if (q) params.set("q", q);
      if (limit) params.set("limit", String(limit));
      if (pinnedOnly) params.set("pinned", "1");
      return (await fetch(`/api/dashboards?${params}`)).json();
    },
    enabled,
  });
}

useDashboards.key = DASHBOARDS_QUERY_KEY;
useDashboards.invalidate = (qc: QueryClient) => qc.invalidateQueries({ queryKey: DASHBOARDS_QUERY_KEY });
