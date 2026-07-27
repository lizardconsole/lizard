"use client";

// Shared saved_views fetch — used by ViewTabs (render the switcher), the
// browse page (resolve which built-in views are hidden), and the view
// settings page (manage everything). One query per (connection, schema,
// table) so all three stay in sync instead of racing separate fetches.
//
// This same table/row shape is reused for more than "a saved view a user
// would recognize as one" (see lib/types/views.ts's SavedViewConfig doc
// comment): a lazily-created hide/show override per built-in view type, and
// one per-table settings row holding maxInlineViews. Both are marked
// config.builtIn so they're always filtered out of what's shown as a real
// saved view.
import { useQuery, type QueryClient } from "@tanstack/react-query";
import type { SavedView } from "@/lib/types";
import type { ViewType } from "./view-types";

// Matches the previous hardcoded MAX_INLINE_SAVED_VIEWS default exactly —
// untouched (no settings row yet), the switcher behaves identically to
// before this was made admin-configurable.
export const DEFAULT_MAX_INLINE_VIEWS = 4;

function savedViewsKey(connectionId: string | undefined, schema: string | undefined, table: string) {
  return ["views", connectionId, schema, table] as const;
}

export function useSavedViews(connectionId: string | undefined, schema: string | undefined, table: string) {
  return useQuery<SavedView[]>({
    queryKey: savedViewsKey(connectionId, schema, table),
    queryFn: async () => {
      const qs = new URLSearchParams({ connectionId: connectionId!, schema: schema!, table });
      const res = await fetch(`/api/views?${qs}`);
      if (!res.ok) throw new Error("failed to load views");
      return res.json();
    },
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

// ---------- partitioning ----------

// Real, user-created saved views — everything except the built-in-override
// and settings rows this same table also carries.
export function customSavedViews(all: SavedView[]): SavedView[] {
  return all.filter((v) => !v.config.builtIn);
}

// The lazily-created hide/show override for one built-in view type, if an
// admin has ever touched it. No row at all = never touched = shown by default.
export function builtInOverride(all: SavedView[], viewType: ViewType): SavedView | undefined {
  return all.find((v) => v.config.builtIn && v.config.viewType === viewType);
}

// The one per-table settings row — distinguished from a built-in override by
// having no viewType of its own.
export function viewSettingsRow(all: SavedView[]): SavedView | undefined {
  return all.find((v) => v.config.builtIn && !v.config.viewType);
}

export function maxInlineViews(all: SavedView[]): number {
  return viewSettingsRow(all)?.config.maxInlineViews ?? DEFAULT_MAX_INLINE_VIEWS;
}
