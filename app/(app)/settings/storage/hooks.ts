"use client";

import { useQuery, type QueryClient } from "@tanstack/react-query";
import type { StorageSummary } from "@/lib/types";
import { request } from "@/lib/request";

export function useStorages() {
  return useQuery<StorageSummary[]>({
    queryKey: ["storages"],
    queryFn: ({ signal }) => request<StorageSummary[]>("/api/settings/storages", { signal }),
  });
}

export namespace useStorages {
  export function invalidate(qc: QueryClient) {
    return qc.invalidateQueries({ queryKey: ["storages"] });
  }
}

interface DataRoot {
  root: string | null;
}

export function useDataRoot(enabled: boolean) {
  return useQuery<DataRoot>({
    queryKey: ["storages", "data-root"],
    queryFn: ({ signal }) => request<DataRoot>("/api/settings/storages/data-root", { signal }),
    enabled,
    staleTime: Infinity,
  });
}

export function useStorage(id: string | undefined) {
  return useQuery<StorageSummary>({
    queryKey: ["storages", id],
    queryFn: ({ signal }) => request<StorageSummary>(`/api/settings/storages/${id}`, { signal }),
    enabled: !!id,
  });
}
