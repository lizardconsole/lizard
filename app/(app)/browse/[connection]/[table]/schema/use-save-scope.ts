"use client";

// Where overrides are written: this table's schema, or a glob like `org_*`.
// Kept in the URL because each tab is its own route — React state would reset
// on every tab change.

import { z } from "zod";
import { resolveTableOverride } from "@/lib/introspect/overrides";
import { isPattern, matchesGlob } from "@/lib/introspect/virtual-fk";
import { useConnectionSchemas } from "@/components/browse/use-connection-schemas";
import { createQuerySchema } from "@/hooks/use-query-schema";
import type { TableMeta, SchemaDetail } from "@/components/browse/use-table-meta";

export const useScopeParams = createQuerySchema({ scope: z.string().default(""), pattern: z.string().default("") });

export interface SaveScope {
  // False on MySQL/Mongo, which have exactly one schema to match against.
  hasSchema: boolean;
  scope: "schema" | "pattern";
  pattern: string;
  saveSchema: string;
  matchedSchemas: string[];
  setScope: (next: "schema" | "pattern") => void;
  setPattern: (next: string) => void;
}

// Tolerates a missing meta: hooks run before each page's early return.
export function useSaveScope(
  meta: TableMeta | null | undefined,
  schemaMeta: SchemaDetail | null | undefined,
  connection: string,
): SaveScope {
  // Scope and pattern move together — set separately, two debounced writes
  // would race and one would revert the other.
  const [{ scope: urlScope, pattern: urlPattern }, setScopeParams] = useScopeParams();
  const { schemas: connSchemas } = useConnectionSchemas(connection);

  // An existing pattern override means the user already manages by pattern.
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
  // `scope=schema` is an explicit opt-out, so it has to outrank detection —
  // otherwise a table with a saved pattern could never be switched back.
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
