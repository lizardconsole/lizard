"use client";

import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { request } from "@/lib/request";
import type { ColumnVisibilityState, Updater } from "@tanstack/react-table";

interface ColumnVisibilityChange {
  column: string;
  hidden: boolean;
}

export function useColumnVisibility(connectionId: string | undefined, schema: string | undefined, table: string) {
  const qc = useQueryClient();
  const enabled = !!connectionId && !!schema && !!table;
  const key = ["column-prefs", connectionId, schema, table];

  const { data, isPending, isError } = useQuery<Record<string, boolean>>({
    queryKey: key,
    queryFn: () =>
      request<Record<string, boolean>>("/api/column-prefs", {
        params: {
          connectionId: connectionId!,
          schema: schema!,
          table,
        },
      }),
    enabled: enabled ?? true,
    staleTime: Infinity,
  });

  const columnVisibility = useMemo<ColumnVisibilityState>(() => {
    const out: ColumnVisibilityState = {};
    for (const [col, hidden] of Object.entries(data ?? {})) out[col] = !hidden;
    return out;
  }, [data]);

  function setColumnVisibility(updater: Updater<ColumnVisibilityState>) {
    if (!enabled) return;
    const next = typeof updater === "function" ? updater(columnVisibility) : updater;
    const changed: ColumnVisibilityChange[] = [];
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
    request.post("/api/column-prefs", { connectionId, schema, table, columns: changed }).catch(() => {
      qc.invalidateQueries({ queryKey: key });
    });
  }

  const loaded = !enabled || !isPending || isError;

  return [columnVisibility, setColumnVisibility, loaded] as const;
}
