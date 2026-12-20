"use client";

import { useQuery, type QueryClient } from "@tanstack/react-query";
import { request } from "@/lib/request";
import type { ExploreView } from "@/lib/types";

const EXPLORE_VIEWS_KEY = ["explore-views"] as const;
const TAGS_QUERY_KEY = ["tags"] as const;

function exploreViewKey(id: string | undefined) {
  return [...EXPLORE_VIEWS_KEY, id] as const;
}

function exploreViewListKey(connection?: string) {
  return connection === undefined ? ([...EXPLORE_VIEWS_KEY, "list"] as const) : ([...EXPLORE_VIEWS_KEY, "list", connection] as const);
}

export function useExploreViews(connection = "", enabled = true) {
  return useQuery<ExploreView[]>({
    queryKey: exploreViewListKey(connection),
    queryFn: ({ signal }) =>
      request<ExploreView[]>("/api/explore/views", { params: { connection: connection || undefined }, signal }),
    enabled,
  });
}

useExploreViews.key = exploreViewListKey;
useExploreViews.itemKey = exploreViewKey;
useExploreViews.invalidate = (qc: QueryClient) => qc.invalidateQueries({ queryKey: EXPLORE_VIEWS_KEY });

export function useExploreView(id: string | undefined) {
  return useQuery<ExploreView>({
    queryKey: exploreViewKey(id),
    queryFn: ({ signal }) => request<ExploreView>(`/api/explore/views/${id}`, { signal }),
    enabled: !!id,
  });
}

export function useTags(q = ""): string[] {
  const { data } = useQuery<string[]>({
    queryKey: [...TAGS_QUERY_KEY, q],
    queryFn: ({ signal }) => request<string[]>("/api/tags", { signal, params: { q } }),
  });
  return data ?? [];
}

useTags.key = TAGS_QUERY_KEY;
useTags.invalidate = (qc: QueryClient) => qc.invalidateQueries({ queryKey: TAGS_QUERY_KEY });
