"use client";

// Lazy, connection-scoped schema list — cheap (no table/column/FK
// introspection), but still a real query for Postgres, so it's only fetched
// once a connection is actually selected (sidebar, connection landing page,
// virtual-FK target picker, ...), not for every registered connection up
// front the way /api/catalog used to. See app/api/catalog/[connection]/schemas.
import { request } from "@/lib/api-client";
import { useQuery, type QueryClient } from "@tanstack/react-query";
import { useConnection } from "@/components/connections/use-connections";
import { supportsSchemas } from "@/lib/types";

function queryKey(connectionName: string | undefined) {
  return ["connection-schemas", connectionName] as const;
}

export function useConnectionSchemas(connectionName: string | undefined) {
  // useConnection, not useConnections() + .find() — the latter is
  // page-bounded and would never resolve a connection outside that page.
  const { connection: conn, isLoading: connLoading } = useConnection(connectionName);
  // Waits for the lookup instead of fetching by default: enabled later
  // flipping false doesn't abort an in-flight request, so firing eagerly
  // would still pay for (and discard) a request on non-postgres connections.
  const needsFetch = !connLoading && (!conn || supportsSchemas(conn.engine));

  const query = useQuery<string[]>({
    queryKey: queryKey(connectionName),
    queryFn: ({ signal }) =>
      request<string[]>(`/api/catalog/${encodeURIComponent(connectionName!)}/schemas`, {
        signal,
      }),
    enabled: !!connectionName && needsFetch,
    staleTime: 60 * 60_000, // same horizon as useCatalog — schema names change rarely
  });

  if (conn && !supportsSchemas(conn.engine)) {
    return { schemas: [conn.database], isLoading: false, error: null };
  }
  return { schemas: query.data ?? [], isLoading: connLoading || query.isLoading, error: query.error as Error | null };
}

useConnectionSchemas.invalidate = (qc: QueryClient, connectionName?: string) =>
  qc.invalidateQueries({ queryKey: connectionName ? queryKey(connectionName) : ["connection-schemas"] });
