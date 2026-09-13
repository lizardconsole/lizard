"use client";

import { z } from "zod";
import { resolveTableOverride } from "@/lib/introspect/overrides";
import { isPattern, matchesGlob } from "@/lib/introspect/virtual-fk";
import { useConnectionSchemas } from "@/components/browse/use-connection-schemas";
import { createQuerySchema } from "@/hooks/use-query-schema";
import type { TableMeta, SchemaDetail } from "@/components/browse/use-table-meta";

export const useScopeParams = createQuerySchema({ scope: z.string().default(""), pattern: z.string().default("") });

export interface SaveScope {
  hasSchema: boolean;
  scope: "schema" | "pattern";
  pattern: string;
  saveSchema: string;
  matchedSchemas: string[];
  setScope: (next: "schema" | "pattern") => void;
  setPattern: (next: string) => void;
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
  const detectedPattern =
    patternTableOverride?.schema ?? meta?.virtualFks.find((v) => isPattern(v.fromSchema))?.fromSchema ?? null;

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
    setScope: (next) =>
      setScopeParams({ scope: next, pattern: next === "schema" ? null : urlPattern || detectedPattern }),
    setPattern: (next) => setScopeParams({ scope: "pattern", pattern: next }),
  };
}
