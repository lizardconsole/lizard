"use client";

import { request } from "@/lib/request";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { useConnection } from "@/components/connections/use-connections";
import { singleSchemaName, supportsSchemas } from "@/lib/types";

function queryKey(connectionName: string | undefined) {
  return ["connection-schemas", connectionName] as const;
}

export function useConnectionSchemas(connectionName: string | undefined) {
  const { connection: conn, isLoading: connLoading } = useConnection(connectionName);
  const needsFetch = !connLoading && (!conn || supportsSchemas(conn.engine));

  const query = useQuery<string[]>({
    queryKey: queryKey(connectionName),
    queryFn: ({ signal }) =>
      request<string[]>(`/api/catalog/${encodeURIComponent(connectionName!)}/schemas`, {
        signal,
      }),
    enabled: !!connectionName && needsFetch,
    staleTime: 60 * 60_000,
  });

  if (conn && !supportsSchemas(conn.engine)) {
    return { schemas: [singleSchemaName(conn)], isLoading: false, error: null };
  }
  return { schemas: query.data ?? [], isLoading: connLoading || query.isLoading, error: query.error as Error | null };
}

useConnectionSchemas.invalidate = (qc: QueryClient, connectionName?: string) =>
  qc.invalidateQueries({ queryKey: connectionName ? queryKey(connectionName) : ["connection-schemas"] });
