import type { TableMeta } from "./use-table-meta";
import { WIDE_WIDGETS } from "@/lib/data/widgets";

export type RowEditorMode = "dialog" | "page";

export const ROW_EDITOR_MODE_PREF_KEY = "rowEditor.mode";

const WIDE_COLUMN_THRESHOLD = 14;

export function heuristicRowEditorMode(meta: TableMeta, isMobile: boolean): RowEditorMode {
  if (isMobile) return "page";
  if (meta.columns.some((c) => WIDE_WIDGETS.has(c.widget))) return "page";
  if (meta.columns.length > WIDE_COLUMN_THRESHOLD) return "page";
  return "dialog";
}

export function resolveRowEditorMode(pref: unknown, meta: TableMeta, isMobile: boolean): RowEditorMode {
  if (pref === "dialog" || pref === "page") return pref;
  return heuristicRowEditorMode(meta, isMobile);
}
