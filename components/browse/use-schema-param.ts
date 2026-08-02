"use client";

// Schema is no longer a path segment — the browse route is
// /browse/<connection>/<table>?schema=<schema>. Callers decide whether a
// schema applies (via supportsSchemas(engine)) and simply omit it when it
// doesn't — MySQL/Mongo have no independent schema, so passing `undefined`
// keeps their URLs free of a misleading `schema=<database name>`.
import { useSearchParams } from "next/navigation";

export function useSchemaParam(): string | undefined {
  return useSearchParams().get("schema") ?? undefined;
}

function schemaQuery(schema: string | undefined): string {
  return schema ? `schema=${encodeURIComponent(schema)}` : "";
}

// Canonical builders for the new browse URLs so links stay consistent.
export function tableHref(args: { connection: string; schema?: string; table: string }): string {
  const q = schemaQuery(args.schema);
  return `/browse/${args.connection}/${encodeURIComponent(args.table)}${q ? `?${q}` : ""}`;
}

export function recordHref(args: {
  connection: string;
  schema?: string;
  table: string;
  // Extra params (e.g. pk, keyTransforms) as raw, unencoded values —
  // URLSearchParams encodes each exactly once, so callers must not
  // pre-encode (that produces double-encoded values like %2522 instead of %22).
  params?: Record<string, string>;
}): string {
  const search = new URLSearchParams(args.params ?? {});
  if (args.schema) search.set("schema", args.schema);
  const qs = search.toString();
  return `/browse/${args.connection}/${encodeURIComponent(args.table)}/record${qs ? `?${qs}` : ""}`;
}

// Everything about a table's schema — reading it and customizing it — lives
// under one route whose tabs are real nested segments (…/schema/columns), so a
// link can open straight at one section and the browser's back button walks
// tabs. `edit` opens that tab in edit mode (was the separate /customize page).
export type SchemaTab = "columns" | "relationships" | "constraints" | "settings" | "views" | "graph";

export function schemaHref(args: {
  connection: string;
  schema?: string;
  table: string;
  tab?: SchemaTab;
  edit?: boolean;
}): string {
  const q = schemaQuery(args.schema);
  const tab = args.tab ?? "columns";
  // Edit mode is a nested segment too (…/schema/columns/edit), not a query
  // flag — nothing that decides *what page you're on* lives in the query.
  return `/browse/${args.connection}/${encodeURIComponent(args.table)}/schema/${tab}${args.edit ? "/edit" : ""}${q ? `?${q}` : ""}`;
}
