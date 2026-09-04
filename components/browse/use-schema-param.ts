"use client";

// Schema is no longer a path segment — the browse route is
// /browse/<connection>/<table>?schema=<schema>. Callers decide whether a
// schema applies (via supportsSchemas(engine)) and simply omit it when it
// doesn't — MySQL/Mongo have no independent schema, so passing `undefined`
// keeps their URLs free of a misleading `schema=<database name>`.
import { useSearchParams } from "next/navigation";
import { search } from "@/lib/query-string";

export function useSchemaParam(): string | undefined {
  return useSearchParams().get("schema") ?? undefined;
}

// Canonical builders for the new browse URLs so links stay consistent.
export interface TableTarget {
  connection: string;
  schema?: string;
  table: string;
}

export function tableHref(args: TableTarget): string {
  return `/browse/${args.connection}/${encodeURIComponent(args.table)}${search({ schema: args.schema })}`;
}

export interface RecordHrefArgs extends TableTarget {
  // Extra params (e.g. pk, keyTransforms) as raw, unencoded values —
  // URLSearchParams encodes each exactly once, so callers must not
  // pre-encode (that produces double-encoded values like %2522 instead of %22).
  params?: Record<string, string>;
}

export function recordHref(args: RecordHrefArgs): string {
  const qs = search({ ...args.params, schema: args.schema });
  return `/browse/${args.connection}/${encodeURIComponent(args.table)}/record${qs}`;
}

// Same nested-segment convention as schemaHref's /edit — edit mode is part
// of the route, not a query flag.
export function recordEditHref(args: RecordHrefArgs): string {
  const qs = search({ ...args.params, schema: args.schema });
  return `/browse/${args.connection}/${encodeURIComponent(args.table)}/record/edit${qs}`;
}

export interface RecordNewHrefArgs extends TableTarget {
  // pk of the row to seed the new one from (Duplicate) — omitted for a plain Add.
  duplicateFromPk?: Record<string, unknown>;
}

export function recordNewHref(args: RecordNewHrefArgs): string {
  const qs = search({
    schema: args.schema,
    from: args.duplicateFromPk ? JSON.stringify(args.duplicateFromPk) : undefined,
  });
  return `/browse/${args.connection}/${encodeURIComponent(args.table)}/record/new${qs}`;
}

// Everything about a table's schema — reading it and customizing it — lives
// under one route whose tabs are real nested segments (…/schema/columns), so a
// link can open straight at one section and the browser's back button walks
// tabs. `edit` opens that tab in edit mode (was the separate /customize page).
export type SchemaTab = "columns" | "relationships" | "constraints" | "settings" | "views" | "graph";

export interface SchemaHrefArgs extends TableTarget {
  tab?: SchemaTab;
  edit?: boolean;
  // Params to carry over — the view/edit toggle passes the current ones so the
  // filter and scope survive it. Tab links omit it: a query that filters
  // columns means nothing to the relationships list.
  search?: URLSearchParams;
}

export function schemaHref(args: SchemaHrefArgs): string {
  const qs = search({ schema: args.schema }, args.search);
  const tab = args.tab ?? "columns";
  // Edit mode is a nested segment too (…/schema/columns/edit), not a query
  // flag — nothing that decides *what page you're on* lives in the query.
  return `/browse/${args.connection}/${encodeURIComponent(args.table)}/schema/${tab}${args.edit ? "/edit" : ""}${qs}`;
}
