"use client";

import { useRef } from "react";
import { useQueries } from "@tanstack/react-query";
import type { Completion } from "@codemirror/autocomplete";
import type { SQLNamespace } from "@codemirror/lang-sql";
import { request } from "@/lib/request";
import { config } from "@/config/client";
import type { SchemaDetail, TableInfo } from "@/lib/types";
import { schemaMetaKey, SCHEMA_META_STALE_TIME_MS } from "./use-table-meta";

export interface SqlCompletionSchema {
  schema?: SQLNamespace;
  defaultSchema?: string;
}

function tableNamespace(tables: TableInfo[]): SQLNamespace {
  const entries: SQLNamespace = {};
  for (const table of tables) {
    entries[table.name] = table.columns.map((col): Completion => ({
      label: col.name,
      type: "property",
      detail: col.dataType,
    }));
  }
  return entries;
}

function build(connections: string[], details: (SchemaDetail | undefined)[]): SqlCompletionSchema {
  const loaded = details.filter((d): d is SchemaDetail => !!d);
  if (loaded.length === 0) return {};
  if (connections.length === 1) {
    const only = loaded[0]!;
    return { schema: { [only.name]: tableNamespace(only.tables) }, defaultSchema: only.name };
  }
  const namespace: SQLNamespace = {};
  connections.forEach((connection, i) => {
    const detail = details[i];
    if (detail) namespace[connection] = { [detail.name]: tableNamespace(detail.tables) };
  });
  return { schema: namespace };
}

export function useSqlCompletionSchema(connections: string[]): SqlCompletionSchema {
  const scoped = connections.slice(0, Math.max(1, config.SQL_COMPLETION_MAX_CONNECTIONS));
  const results = useQueries({
    queries: scoped.map((connection) => ({
      queryKey: schemaMetaKey(connection, undefined),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        request<SchemaDetail>(`/api/catalog/${encodeURIComponent(connection)}`, { signal }),
      staleTime: SCHEMA_META_STALE_TIME_MS,
    })),
  });

  const key = scoped.map((name, i) => `${name}:${results[i]?.dataUpdatedAt ?? 0}`).join("|");
  const cache = useRef<{ key: string; value: SqlCompletionSchema }>({ key: "", value: {} });
  if (cache.current.key !== key) {
    cache.current = {
      key,
      value: build(
        scoped,
        results.map((r) => r.data),
      ),
    };
  }
  return cache.current.value;
}
