"use client";

// Per-user "Columns" visibility toggle for the grid, persisted server-side
// (see /api/column-prefs) so it survives reloads and follows the user across
// devices/browsers. Distinct from table-customization's "hidden" column
// override, which is a shared structural hide applied for every user across
// every surface (grid, record page, RowEditor).
import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { VisibilityState, Updater } from "@tanstack/react-table";

// `schema` should be the resolved, always-concrete schema (e.g. TableMeta's
// internal schemaMeta.name, not the possibly-undefined public meta.schema) —
// this is a storage key, not something shown in a URL, so every engine needs
// a real value here.
export function useColumnVisibility(connectionId: string | undefined, schema: string | undefined, table: string) {
  const qc = useQueryClient();
  const enabled = !!connectionId && !!schema && !!table;
  const key = ["column-prefs", connectionId, schema, table];

  const { data, isPending, isError } = useQuery<Record<string, boolean>>({
    queryKey: key,
    queryFn: async () => {
      const qs = new URLSearchParams({
        connectionId: connectionId!,
        schema: schema!,
        table,
      });
      const res = await fetch(`/api/column-prefs?${qs}`);
      if (!res.ok) throw new Error("failed to load column prefs");
      return res.json();
    },
    enabled,
    staleTime: Infinity,
  });

  // stored map is { [column]: hidden }; TanStack's VisibilityState is
  // { [column]: isVisible } (absent = visible) — invert on the way in.
  const columnVisibility = useMemo<VisibilityState>(() => {
    const out: VisibilityState = {};
    for (const [col, hidden] of Object.entries(data ?? {})) out[col] = !hidden;
    return out;
  }, [data]);

  function setColumnVisibility(updater: Updater<VisibilityState>) {
    if (!enabled) return;
    const next = typeof updater === "function" ? updater(columnVisibility) : updater;
    // All/None (or any other multi-column change) can touch every column at
    // once — collect the actual diffs and send them as one request rather
    // than one fetch per column (a wide table turned this into dozens of
    // requests for a single click).
    const changed: { column: string; hidden: boolean }[] = [];
    for (const [col, visible] of Object.entries(next)) {
      if (columnVisibility[col] === visible) continue;
      changed.push({ column: col, hidden: !visible });
    }
    if (changed.length === 0) return;

    qc.setQueryData<Record<string, boolean>>(key, (old) => {
      const out = { ...old };
      for (const c of changed) out[c.column] = c.hidden;
      return out;
    });
    fetch("/api/column-prefs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ connectionId, schema, table, columns: changed }),
    }).catch(() => {
      qc.invalidateQueries({ queryKey: key });
    });
  }

  // Settled, not "succeeded": a caller gating a fetch on this must proceed
  // when the prefs endpoint fails, or the grid waits forever on a preference.
  // Disabled counts as settled — there is nothing to wait for.
  const loaded = !enabled || !isPending || isError;

  return [columnVisibility, setColumnVisibility, loaded] as const;
}
