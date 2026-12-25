"use client";

import { Table, Kanban, GalleryHorizontal, Calendar, ListTree, Braces, type LucideIcon } from "lucide-react";
import { isSmallTable } from "@/lib/row-estimate";
import { isKanbanGroupable } from "@/lib/introspect/heuristics";
import type { SavedView } from "@/lib/types";
import type { TableMeta, ColumnMeta } from "./use-table-meta";

export type ViewType = "table" | "documents" | "kanban" | "gallery" | "calendar" | "tree";

export const VIEW_LABELS: Record<ViewType, string> = {
  table: "Table",
  documents: "Documents",
  kanban: "Kanban",
  gallery: "Gallery",
  calendar: "Calendar",
  tree: "Tree",
};

export const VIEW_ICONS: Record<ViewType, LucideIcon> = {
  table: Table,
  documents: Braces,
  kanban: Kanban,
  gallery: GalleryHorizontal,
  calendar: Calendar,
  tree: ListTree,
};

const SMALL_TABLE_ROW_THRESHOLD = 100_000;

export function kanbanGroupColumns(meta: TableMeta): ColumnMeta[] {
  const smallTable = isSmallTable(meta.table.rowEstimate, SMALL_TABLE_ROW_THRESHOLD);
  return meta.columns.filter(
    (c) =>
      !c.hidden &&
      isKanbanGroupable(c.widget, c.options) &&
      (smallTable || meta.table.indexedColumns.includes(c.col.name)),
  );
}

export function dateColumns(meta: TableMeta): ColumnMeta[] {
  return meta.columns.filter(
    (c) =>
      !c.hidden && (c.col.udtName === "date" || c.col.udtName.startsWith("timestamp")) && meta.table.indexedColumns.includes(c.col.name),
  );
}

export function selfRefColumn(meta: TableMeta): string | null {
  const self = meta.relations.find(
    (r) =>
      r.from.columns.length === 1 &&
      r.from.table === meta.table.name &&
      r.to.table === meta.table.name &&
      r.from.schema === r.to.schema &&
      r.from.connectionId === r.to.connectionId,
  );
  return self?.from.columns[0] ?? null;
}

export function candidateViews(meta: TableMeta): ViewType[] {
  const v: ViewType[] = ["table", "documents", "gallery"];
  if (kanbanGroupColumns(meta).length) v.push("kanban");
  if (dateColumns(meta).length) v.push("calendar");
  if (selfRefColumn(meta)) v.push("tree");
  return v;
}

export function availableViews(meta: TableMeta, savedViews: SavedView[]): ViewType[] {
  const hiddenBuiltIns = new Set(
    savedViews.filter((v) => v.config.builtIn && v.config.viewType && v.config.hidden).map((v) => v.config.viewType as ViewType),
  );
  return candidateViews(meta).filter((v) => v === "table" || !hiddenBuiltIns.has(v));
}
