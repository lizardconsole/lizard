"use client";

import { useQuery } from "@tanstack/react-query";
import { request } from "@/lib/request";
import type { DatabaseSize } from "@/app/api/catalog/[connection]/size/route";

export function useDatabaseSize(connectionName: string | undefined): number | null {
  const { data } = useQuery<DatabaseSize>({
    queryKey: ["database-size", connectionName],
    queryFn: ({ signal }) => request<DatabaseSize>(`/api/catalog/${encodeURIComponent(connectionName!)}/size`, { signal }),
    enabled: !!connectionName,
    staleTime: 60 * 60_000,
  });
  return data?.sizeBytes ?? null;
}
