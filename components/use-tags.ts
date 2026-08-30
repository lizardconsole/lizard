"use client";

import { useQuery, type QueryClient } from "@tanstack/react-query";
import { request } from "@/lib/api-client";

const TAGS_QUERY_KEY = ["tags"] as const;

export function useTags(q = ""): string[] {
  const { data } = useQuery<string[]>({
    queryKey: [...TAGS_QUERY_KEY, q],
    queryFn: ({ signal }) => request<string[]>("/api/tags", { signal, params: { q } }),
  });
  return data ?? [];
}

useTags.key = TAGS_QUERY_KEY;
useTags.invalidate = (qc: QueryClient) => qc.invalidateQueries({ queryKey: TAGS_QUERY_KEY });
