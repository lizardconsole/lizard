"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { request } from "@/lib/request";
import type { CatalogColumn } from "@/lib/types";
import { invalidateRows } from "./data-queries";
import { dataApiUrl } from "./data-api";
import type { TableMeta } from "./use-table-meta";

export interface TableKeyActions {
  saving: boolean;
  error: string | null;
  setKey(columns: string[]): Promise<string | null>;
  clearKey(): Promise<string | null>;
}

export function guessKeyColumn(tableName: string, columns: CatalogColumn[]): string | null {
  const names = columns.map((c) => c.name);
  const singular = tableName.endsWith("s") ? tableName.slice(0, -1) : tableName;
  return (
    names.find((n) => n.toLowerCase() === "id") ??
    names.find((n) => n.toLowerCase() === `${singular.toLowerCase()}_id`) ??
    names.find((n) => n.toLowerCase().endsWith("_id")) ??
    null
  );
}

export function useTableKey(meta: TableMeta): TableKeyActions {
  const qc = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const url = dataApiUrl({ connection: meta.connection, schema: meta.schema, table: meta.table.name, path: "key" });

  async function run(send: () => Promise<unknown>): Promise<string | null> {
    setSaving(true);
    setError(null);
    try {
      await send();
      await qc.invalidateQueries({ queryKey: ["schema-meta", meta.connection] });
      await invalidateRows(qc, { connection: meta.connection, schema: meta.schema, table: meta.table.name });
      return null;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setError(message);
      return message;
    } finally {
      setSaving(false);
    }
  }

  return {
    saving,
    error,
    setKey: (columns) => run(() => request.patch(url, { columns })),
    clearKey: () => run(() => request.del(url)),
  };
}
