"use client";

import { useQuery, type QueryClient } from "@tanstack/react-query";
import { request } from "@/lib/request";
import type { ExploreView } from "@/lib/types";

const EXPLORE_VIEWS_KEY = ["explore-views"] as const;

function exploreViewKey(id: string | undefined) {
  return [...EXPLORE_VIEWS_KEY, id] as const;
}

export function useExploreViews(enabled = true) {
  return useQuery<ExploreView[]>({
    queryKey: EXPLORE_VIEWS_KEY,
    queryFn: ({ signal }) => request<ExploreView[]>("/api/explore/views", { signal }),
    enabled,
  });
}

useExploreViews.key = EXPLORE_VIEWS_KEY;
useExploreViews.itemKey = exploreViewKey;
useExploreViews.invalidate = (qc: QueryClient) => qc.invalidateQueries({ queryKey: EXPLORE_VIEWS_KEY });

export function useExploreView(id: string | undefined) {
  return useQuery<ExploreView>({
    queryKey: exploreViewKey(id),
    queryFn: ({ signal }) => request<ExploreView>(`/api/explore/views/${id}`, { signal }),
    enabled: !!id,
  });
}
