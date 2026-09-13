"use client";

import { useQuery, type QueryClient } from "@tanstack/react-query";
import { request } from "@/lib/request";
import type { SavedView } from "@/lib/types";
import type { ViewType } from "./view-types";

export const DEFAULT_MAX_INLINE_VIEWS = 4;

function savedViewsKey(connectionId: string | undefined, schema: string | undefined, table: string) {
  return ["views", connectionId, schema, table] as const;
}

export function useSavedViews(connectionId: string | undefined, schema: string | undefined, table: string) {
  return useQuery<SavedView[]>({
    queryKey: savedViewsKey(connectionId, schema, table),
    queryFn: () =>
      request<SavedView[]>("/api/views", { params: { connectionId: connectionId!, schema: schema!, table } }),
    enabled: !!connectionId && !!schema,
  });
}

useSavedViews.key = savedViewsKey;
useSavedViews.invalidate = (
  qc: QueryClient,
  connectionId: string | undefined,
  schema: string | undefined,
  table: string,
) => qc.invalidateQueries({ queryKey: savedViewsKey(connectionId, schema, table) });

export function customSavedViews(all: SavedView[]): SavedView[] {
  return all.filter((v) => !v.config.builtIn);
}

export function builtInOverride(all: SavedView[], viewType: ViewType): SavedView | undefined {
  return all.find((v) => v.config.builtIn && v.config.viewType === viewType);
}

export function viewSettingsRow(all: SavedView[]): SavedView | undefined {
  return all.find((v) => v.config.builtIn && !v.config.viewType);
}

export function maxInlineViews(all: SavedView[]): number {
  return viewSettingsRow(all)?.config.maxInlineViews ?? DEFAULT_MAX_INLINE_VIEWS;
}
