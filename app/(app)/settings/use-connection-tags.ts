"use client";

import { request } from "@/lib/request";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { CONNECTION_TAGS_QUERY_KEY } from "@/lib/query-keys";

export function useConnectionTags(): string[] {
  const { data } = useQuery<string[]>({
    queryKey: CONNECTION_TAGS_QUERY_KEY,
    queryFn: ({ signal }) => request<string[]>("/api/connections/tags", { signal }),
  });
  return data ?? [];
}

useConnectionTags.key = CONNECTION_TAGS_QUERY_KEY;
useConnectionTags.invalidate = (qc: QueryClient) => qc.invalidateQueries({ queryKey: CONNECTION_TAGS_QUERY_KEY });
