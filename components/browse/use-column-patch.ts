"use client";

import { useQueryClient } from "@tanstack/react-query";
import { invalidateConnections } from "@/components/connections/use-connections";
import type { ColumnOverride, ColumnOverridePatch } from "@/lib/types";
import { invalidateRows } from "./data-queries";
import { patchColumnOverride } from "./save-override";
import type { TableMeta } from "./use-table-meta";

export function useColumnPatch(meta: TableMeta, override: ColumnOverride | undefined) {
  const qc = useQueryClient();

  return async function patchColumn(column: string, patch: ColumnOverridePatch): Promise<void> {
    await patchColumnOverride({
      connectionId: meta.connectionId,
      schema: override?.schema ?? meta.resolvedSchema,
      table: override?.table ?? meta.table.name,
      column,
      patch,
    });
    invalidateConnections(qc);
    qc.invalidateQueries({ queryKey: ["schema-meta", meta.connection] });
    invalidateRows(qc, { connection: meta.connection, schema: meta.schema, table: meta.table.name });
  };
}
