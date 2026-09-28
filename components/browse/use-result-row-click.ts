"use client";

import { useMemo } from "react";
import { useRouter } from "next/navigation";
import type { QueryResult } from "@/lib/types";
import { useSchemaMeta } from "@/components/browse/use-table-meta";
import { resultSourceTable, rowDetailHrefBuilder } from "./result-row-link";

export type ResultRowClick = (row: Record<string, unknown>) => void;

export function useResultRowClick(connection: string | undefined, result: QueryResult | null): ResultRowClick | undefined {
  const router = useRouter();
  const source = useMemo(() => (result ? resultSourceTable(result) : undefined), [result]);
  const { schemaMeta } = useSchemaMeta(connection, source?.schema);
  const tableInfo = schemaMeta?.tables.find((t) => t.name === source?.table);

  const detailHrefFor = useMemo(() => {
    if (!connection || !result || !source || !tableInfo) return undefined;
    return rowDetailHrefBuilder(connection, source, tableInfo, result.columns);
  }, [connection, result, source, tableInfo]);

  return useMemo(() => {
    if (!detailHrefFor) return undefined;
    return (row: Record<string, unknown>) => {
      const href = detailHrefFor(row);
      if (href) router.push(href);
    };
  }, [detailHrefFor, router]);
}
