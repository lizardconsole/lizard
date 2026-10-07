"use client";

import { useQuery } from "@tanstack/react-query";
import { request } from "@/lib/request";
import { dataApiUrl } from "./data-api";

interface RowResponse {
  row: Record<string, unknown>;
}

export function useFreshRow(
  connection: string,
  schema: string | undefined,
  table: string,
  pk: Record<string, unknown> | null,
  enabled: boolean,
) {
  return useQuery<Record<string, unknown>>({
    queryKey: ["row-editor-row", connection, schema, table, pk],
    queryFn: async () => {
      const body = await request<RowResponse>(
        dataApiUrl({
          connection,
          table,
          path: "row",
          schema,
          params: { pk: JSON.stringify(pk) },
        }),
      );
      return body.row;
    },
    enabled: enabled && !!pk,
    staleTime: 0,
    retry: false,
  });
}
