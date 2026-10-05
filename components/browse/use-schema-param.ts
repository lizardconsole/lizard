"use client";

import { useSearchParams } from "next/navigation";
import { search } from "@/lib/query-string";

export function useSchemaParam(): string | undefined {
  return useSearchParams().get("schema") ?? undefined;
}

export interface TableTarget {
  connection: string;
  schema: string | undefined;
  table: string;
}

export interface ColumnTarget extends TableTarget {
  column: string;
}

export function tableHref(args: TableTarget): string {
  return `/browse/${args.connection}/${encodeURIComponent(args.table)}${search({ schema: args.schema })}`;
}

export interface RecordHrefArgs extends TableTarget {
  params?: Record<string, string>;
}

export function recordHref(args: RecordHrefArgs): string {
  const qs = search({ ...args.params, schema: args.schema });
  return `/browse/${args.connection}/${encodeURIComponent(args.table)}/record${qs}`;
}

export function recordEditHref(args: RecordHrefArgs): string {
  const qs = search({ ...args.params, schema: args.schema });
  return `/browse/${args.connection}/${encodeURIComponent(args.table)}/record/edit${qs}`;
}

export interface RecordNewHrefArgs extends TableTarget {
  duplicateFromPk?: Record<string, unknown>;
  redirect?: string;
}

export function recordNewHref(args: RecordNewHrefArgs): string {
  const qs = search({
    schema: args.schema,
    from: args.duplicateFromPk ? JSON.stringify(args.duplicateFromPk) : undefined,
    redirect: args.redirect,
  });
  return `/browse/${args.connection}/${encodeURIComponent(args.table)}/record/new${qs}`;
}

export type SchemaTab = "columns" | "relationships" | "constraints" | "settings" | "views" | "graph";

export interface SchemaHrefArgs extends TableTarget {
  tab?: SchemaTab;
  edit?: boolean;
  search?: URLSearchParams;
}

export function schemaHref(args: SchemaHrefArgs): string {
  const qs = search({ schema: args.schema }, args.search);
  const tab = args.tab ?? "columns";
  return `/browse/${args.connection}/${encodeURIComponent(args.table)}/schema/${tab}${args.edit ? "/edit" : ""}${qs}`;
}
