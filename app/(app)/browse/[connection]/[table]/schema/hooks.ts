"use client";

import { z } from "zod";
import { usePathname, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { isPattern, matchesGlob, vfkMatchesSource } from "@/lib/introspect/virtual-fk";
import type { VirtualFk } from "@/lib/types";
import { useConnectionSchemas, useSchemaParam, useTableOverrides, useVirtualFks } from "@/components/browse/hooks";
import { useTableDetail, useTableMeta, type TableMeta } from "@/components/browse/use-table-meta";
import { invalidateConnections } from "@/components/connections/hooks";
import { invalidateRows } from "@/components/browse/data-queries";
import { createQuerySchema } from "@/hooks/query-schema";
import { useConnectionTableParams } from "../hooks";

export const useScopeParams = createQuerySchema({ scope: z.string().default(""), pattern: z.string().default("") });

export interface SaveScope {
  hasSchema: boolean;
  scope: "schema" | "pattern";
  pattern: string;
  saveSchema: string | null;
  matchedSchemas: string[];
  setScope(next: "schema" | "pattern"): void;
  setPattern(next: string): void;
}

export function useSaveScope(
  meta: TableMeta | null | undefined,
  connection: string,
): SaveScope {
  const [{ scope: urlScope, pattern: urlPattern }, setScopeParams] = useScopeParams();
  const { schemas: connSchemas } = useConnectionSchemas(connection);

  const { patternTable: patternTableOverride } = useTableOverrides(meta);
  const virtualFks = useTableVirtualFks(meta);
  const detectedPattern = patternTableOverride?.schema ?? virtualFks.find((v) => isPattern(v.fromSchema))?.fromSchema ?? null;

  const hasSchema = meta?.schema != null;
  const scope: "schema" | "pattern" = !hasSchema
    ? "schema"
    : urlScope === "schema"
      ? "schema"
      : urlScope === "pattern" || urlPattern || detectedPattern
        ? "pattern"
        : "schema";
  const pattern = hasSchema && scope === "pattern" ? (urlPattern ?? detectedPattern ?? "") : "";

  return {
    hasSchema,
    scope,
    pattern,
    saveSchema: scope === "pattern" && pattern ? pattern : (meta?.schema ?? null),
    matchedSchemas: scope === "pattern" && pattern ? connSchemas.filter((s) => matchesGlob(pattern, s)) : [],
    setScope: (next) => setScopeParams({ scope: next, pattern: next === "schema" ? null : urlPattern || detectedPattern }),
    setPattern: (next) => setScopeParams({ scope: "pattern", pattern: next }),
  };
}

export function useTableVirtualFks(meta: TableMeta | null | undefined): VirtualFk[] {
  const all = useVirtualFks(meta?.connectionId);
  return useMemo(
    () => (meta ? all.filter((v) => vfkMatchesSource(v, meta.connectionId, meta.schema, meta.table.name)) : []),
    [all, meta],
  );
}

export function withoutVfk(searchParams: URLSearchParams): URLSearchParams {
  const q = new URLSearchParams(searchParams);
  q.delete("vfk");
  return q;
}

export function useSchemaTab() {
  const params = useConnectionTableParams();
  const schema = useSchemaParam();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { meta, connection, schemaMeta, isLoading } = useTableMeta(params.connection, schema, params.table);
  const { detail } = useTableDetail(meta);
  const qc = useQueryClient();

  return {
    connection: params.connection,
    table: params.table,
    schema,
    meta,
    detail,
    connectionOption: connection,
    schemaMeta,
    isLoading,
    edit: pathname.endsWith("/edit"),
    returnSearch: withoutVfk(searchParams),
    invalidate() {
      if (!meta) return;
      invalidateConnections(qc);
      qc.invalidateQueries({ queryKey: ["schema-meta", meta.connection] });
      qc.invalidateQueries({ queryKey: useVirtualFks.key() });
      invalidateRows(qc, { connection: meta.connection, schema: meta.schema, table: meta.table.name });
    },
  };
}
