"use client";

import { useRouter } from "next/navigation";
import type { TableMeta } from "./use-table-meta";
import { useTablePrefs } from "./use-table-prefs";
import { ROW_EDITOR_MODE_PREF_KEY, type RowEditorMode } from "./row-editor-mode";

export function RowEditorModeToggle({ meta, mode, href }: { meta: TableMeta; mode: RowEditorMode; href: string }) {
  const router = useRouter();
  const [, setPref] = useTablePrefs(meta.connectionId, meta.resolvedSchema, meta.table.name);
  const target: RowEditorMode = mode === "page" ? "dialog" : "page";
  return (
    <button
      type="button"
      onClick={() => {
        setPref(ROW_EDITOR_MODE_PREF_KEY, target);
        router.push(href);
      }}
      className="text-[12px] shrink-0 hoverable rounded-md px-2 py-1"
      style={{ color: "var(--muted-foreground-faint)" }}
    >
      {target === "page" ? "Open as full page" : "Use compact dialog"}
    </button>
  );
}
