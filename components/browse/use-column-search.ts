"use client";

import { useMemo } from "react";
import type { ColumnMeta } from "./use-table-meta";

export function useColumnSearch<T extends { id: string }>(
  toggleableColumns: T[],
  columns: ColumnMeta[],
  search: string,
) {
  const metaByName = useMemo(() => new Map(columns.map((cm) => [cm.col.name, cm] as const)), [columns]);

  return useMemo(() => {
    const q = search.trim().toLowerCase();
    return toggleableColumns
      .map((column) => ({ column, cm: metaByName.get(column.id) }))
      .filter(({ cm, column }) => !q || (cm?.label ?? column.id).toLowerCase().includes(q));
  }, [toggleableColumns, metaByName, search]);
}
