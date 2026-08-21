"use client";

// Phase 8.4 — which alternate views a table can offer, derived from its schema.
import { Table, Kanban, GalleryHorizontal, Calendar, ListTree, type LucideIcon } from "lucide-react";
import { isSmallTable } from "@/lib/row-estimate";
import type { SavedView } from "@/lib/types";
import type { TableMeta, ColumnMeta } from "./use-table-meta";

export type ViewType = "table" | "kanban" | "gallery" | "calendar" | "tree";

export const VIEW_LABELS: Record<ViewType, string> = {
  table: "Table",
  kanban: "Kanban",
  gallery: "Gallery",
  calendar: "Calendar",
  tree: "Tree",
};

export const VIEW_ICONS: Record<ViewType, LucideIcon> = {
  table: Table,
  kanban: Kanban,
  gallery: GalleryHorizontal,
  calendar: Calendar,
  tree: ListTree,
};

// Below this row-estimate, listGroupedRows' DISTINCT/windowed-fetch/COUNT
// queries are cheap enough on a full scan that we don't need an index to
// offer a grouped view — same threshold listRows uses for exact counts (see
// app/api/data/crud.ts). Unlike defaultSortFor's indexed-only policy (an
// invisible, automatic pick where any unindexed cost is a silent surprise),
// kanban/calendar are a deliberate, user-initiated choice, so a small-table
// carve-out is safe here.
const SMALL_TABLE_ROW_THRESHOLD = 100_000;

// Columns worth grouping a kanban by: enum / check-IN / boolean / single FK /
// an explicit "select" widget override, restricted to indexed columns once
// the table is too big to full-scan cheaply — see listGroupedRows in
// app/api/data/crud.ts. `c.options` alone would miss a select widget set
// without a custom options list (relying on whatever distinct values the
// data actually has) — listGroupedRows discovers group values dynamically
// server-side, so there's no need for a pre-declared list here either.
export function kanbanGroupColumns(meta: TableMeta): ColumnMeta[] {
  const smallTable = isSmallTable(meta.table.rowEstimate, SMALL_TABLE_ROW_THRESHOLD);
  return meta.columns.filter(
    (c) =>
      !c.hidden &&
      (!!c.options || c.widget === "select" || c.col.udtName === "bool" || !!c.ref) &&
      (smallTable || meta.table.indexedColumns.includes(c.col.name)),
  );
}

// Date/timestamp columns a calendar can place rows on. Unlike kanban, calendar
// requires the column to be **indexed** regardless of table size: the calendar
// loads each visible day via a range predicate (col >= day AND col < day+1, see
// listGroupedRows' day branch), which is only cheap when that predicate is
// index-backed. An unindexed date column would turn every day into a full scan,
// so such columns simply aren't offered a calendar view.
export function dateColumns(meta: TableMeta): ColumnMeta[] {
  return meta.columns.filter(
    (c) =>
      !c.hidden &&
      (c.col.udtName === "date" || c.col.udtName.startsWith("timestamp")) &&
      meta.table.indexedColumns.includes(c.col.name),
  );
}

// The single-column FK that points back at this same table, if any (→ tree).
export function selfRefColumn(meta: TableMeta): string | null {
  const fk = meta.table.foreignKeys.find(
    (f) => f.columns.length === 1 && f.referencedTable === meta.table.name && f.referencedSchema === meta.schema,
  );
  return fk?.columns[0] ?? null;
}

// Every view type this table qualifies for on its own schema shape, before
// the per-table "hide this view" override below is applied — the customize
// page's toggle list needs the full candidate set (including ones currently
// hidden), or hiding one would have no way back short of clearing overrides.
export function candidateViews(meta: TableMeta): ViewType[] {
  const v: ViewType[] = ["table", "gallery"];
  if (kanbanGroupColumns(meta).length) v.push("kanban");
  if (dateColumns(meta).length) v.push("calendar");
  if (selfRefColumn(meta)) v.push("tree");
  return v;
}

// `savedViews` is the same fetch ViewTabs/the settings page use (see
// components/browse/use-saved-views.ts) — a built-in view's hide/show state
// lives in a lazily-created saved_views row (config.builtIn + viewType), not
// on TableMeta itself, so this needs that list passed in rather than being a
// pure function of the schema alone.
export function availableViews(meta: TableMeta, savedViews: SavedView[]): ViewType[] {
  const hiddenBuiltIns = new Set(
    savedViews
      .filter((v) => v.config.builtIn && v.config.viewType && v.config.hidden)
      .map((v) => v.config.viewType as ViewType),
  );
  // "table" is always the baseline view — never filtered, even if a stale
  // override somehow listed it.
  return candidateViews(meta).filter((v) => v === "table" || !hiddenBuiltIns.has(v));
}
