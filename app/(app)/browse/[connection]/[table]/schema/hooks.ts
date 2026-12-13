"use client";

import { z } from "zod";
import { usePathname, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { resolveTableOverride } from "@/lib/introspect/overrides";
import { isPattern, matchesGlob } from "@/lib/introspect/virtual-fk";
import { useConnectionSchemas, useSchemaParam } from "@/components/browse/hooks";
import { useTableMeta, type TableMeta, type SchemaDetail } from "@/components/browse/use-table-meta";
import { invalidateConnections } from "@/components/connections/hooks";
import { invalidateRows } from "@/components/browse/data-queries";
import { createQuerySchema } from "@/hooks/query-schema";
import { useConnectionTableParams } from "../hooks";

export const useScopeParams = createQuerySchema({ scope: z.string().default(""), pattern: z.string().default("") });

export interface SaveScope {
  hasSchema: boolean;
  scope: "schema" | "pattern";
  pattern: string;
  saveSchema: string;
  matchedSchemas: string[];
  setScope(next: "schema" | "pattern"): void;
  setPattern(next: string): void;
}

export function useSaveScope(
  meta: TableMeta | null | undefined,
  schemaMeta: SchemaDetail | null | undefined,
  connection: string,
): SaveScope {
  const [{ scope: urlScope, pattern: urlPattern }, setScopeParams] = useScopeParams();
  const { schemas: connSchemas } = useConnectionSchemas(connection);

  const patternTableOverride =
    meta && schemaMeta
      ? resolveTableOverride(
          schemaMeta.tableOverrides.filter((o) => isPattern(o.schema)),
          meta.connectionId,
          meta.resolvedSchema,
          meta.table.name,
        )
      : null;
  const detectedPattern = patternTableOverride?.schema ?? meta?.virtualFks.find((v) => isPattern(v.fromSchema))?.fromSchema ?? null;

  const hasSchema = meta?.schema !== undefined;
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
    saveSchema: scope === "pattern" && pattern ? pattern : (meta?.resolvedSchema ?? ""),
    matchedSchemas: scope === "pattern" && pattern ? connSchemas.filter((s) => matchesGlob(pattern, s)) : [],
    setScope: (next) => setScopeParams({ scope: next, pattern: next === "schema" ? null : urlPattern || detectedPattern }),
    setPattern: (next) => setScopeParams({ scope: "pattern", pattern: next }),
  };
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
  const qc = useQueryClient();

  return {
    connection: params.connection,
    table: params.table,
    schema,
    meta,
    connectionOption: connection,
    schemaMeta,
    isLoading,
    edit: pathname.endsWith("/edit"),
    returnSearch: withoutVfk(searchParams),
    invalidate() {
      if (!meta) return;
      invalidateConnections(qc);
      qc.invalidateQueries({ queryKey: ["schema-meta", meta.connection] });
      invalidateRows(qc, { connection: meta.connection, schema: meta.schema, table: meta.table.name });
    },
  };
}
