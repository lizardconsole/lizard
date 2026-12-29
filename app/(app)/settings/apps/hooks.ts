"use client";

import { useQuery, type QueryClient } from "@tanstack/react-query";
import type { AppDetail, AppSummary } from "@/lib/types/app";
import { request } from "@/lib/request";

export function useApps() {
  return useQuery<AppSummary[]>({
    queryKey: ["apps"],
    queryFn: ({ signal }) => request<AppSummary[]>("/api/apps", { signal }),
  });
}

export namespace useApps {
  export function invalidate(qc: QueryClient) {
    return qc.invalidateQueries({ queryKey: ["apps"] });
  }
}

export function useApp(id: string | undefined) {
  return useQuery<AppDetail>({
    queryKey: ["apps", id],
    queryFn: ({ signal }) => request<AppDetail>(`/api/apps/${id}`, { signal }),
    enabled: !!id,
  });
}
