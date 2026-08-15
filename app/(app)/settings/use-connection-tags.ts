"use client";

// Every tag in use across the connection registry — suggestions when editing a
// connection's tags, and the facet list when filtering the connections list.
// Served from the server's in-memory tag index (see listConnectionTags), so
// this is cheap enough to keep fresh rather than deriving it from whatever
// subset of connections a page happens to have loaded.
import { request } from "@/lib/api-client";
import { useQuery, type QueryClient } from "@tanstack/react-query";

const CONNECTION_TAGS_QUERY_KEY = ["connection-tags"] as const;

export function useConnectionTags(): string[] {
  const { data } = useQuery<string[]>({
    queryKey: CONNECTION_TAGS_QUERY_KEY,
    queryFn: ({ signal }) => request<string[]>("/api/connections/tags", { signal }),
  });
  return data ?? [];
}

useConnectionTags.key = CONNECTION_TAGS_QUERY_KEY;
useConnectionTags.invalidate = (qc: QueryClient) => qc.invalidateQueries({ queryKey: CONNECTION_TAGS_QUERY_KEY });
