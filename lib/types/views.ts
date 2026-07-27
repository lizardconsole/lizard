// Phase 8.9 — per-record comment (Lizard-side, keyed by a canonical PK string).
export interface RecordComment {
  id: string;
  authorId: string;
  authorName: string | null;
  connectionId: string;
  schema: string;
  table: string;
  pkKey: string;
  body: string;
  createdAt: string;
}

// Phase 8.3 — a saved view: named filter/sort/columns/view-type for one table.
export interface SavedView {
  id: string;
  ownerId: string;
  shared: boolean;
  connectionId: string;
  schema: string;
  table: string;
  name: string;
  config: SavedViewConfig;
  createdAt: string;
}

export interface SavedViewConfig {
  filterSet?: unknown; // FilterSet (lib/data/filters) — stored opaquely here
  sort?: string;
  sortDir?: "asc" | "desc";
  search?: string;
  columnVisibility?: Record<string, boolean>;
  viewType?: "table" | "kanban" | "gallery" | "calendar" | "tree";
  groupBy?: string | null;
  // Phase 8.8 — auto-refresh interval in ms; 0/undefined = off (the default).
  refreshMs?: number;

  // View-visibility system: reuses this same saved_views row/config
  // mechanism for two things that aren't "a saved view" a user would ever
  // see listed as one (see components/browse/use-saved-views.ts):
  //   - a hide/show override for a built-in view type (viewType set, no
  //     filterSet/sort/etc.) — lazily created only once an admin actually
  //     hides one; untouched built-ins stay purely heuristic (no row at all).
  //   - one per-table settings row (viewType unset) holding maxInlineViews.
  // Both are marked builtIn so they're never confused with (or shown as) a
  // real user-created view.
  builtIn?: boolean;
  // Real saved views use this too — "self-created views can be hidden, not
  // just deleted" reuses the exact same flag.
  hidden?: boolean;
  // Per-table: how many views (built-in + saved, combined) show inline in
  // the tab row before the rest overflow into the dropdown. Only meaningful
  // on the settings row (builtIn && !viewType) — see DEFAULT_MAX_INLINE_VIEWS.
  maxInlineViews?: number;
}
