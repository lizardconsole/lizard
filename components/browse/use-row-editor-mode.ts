"use client";

import { useTablePrefs } from "./use-table-prefs";
import { useIsMobile } from "@/hooks/use-mobile";
import type { TableMeta } from "./use-table-meta";
import { resolveRowEditorMode, ROW_EDITOR_MODE_PREF_KEY, type RowEditorMode } from "./row-editor-mode";

export function useRowEditorMode(meta: TableMeta | null): RowEditorMode {
  const isMobile = useIsMobile();
  const [prefs] = useTablePrefs(meta?.connectionId, meta?.resolvedSchema, meta?.table.name ?? "");
  if (!meta) return "dialog";
  return resolveRowEditorMode(prefs[ROW_EDITOR_MODE_PREF_KEY], meta, isMobile);
}
