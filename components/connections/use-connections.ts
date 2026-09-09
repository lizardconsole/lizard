"use client";

// Replaced useCatalog, which fetched every readable connection unbounded and
// let each caller .find() through it. Split by what callers actually ask:
// useConnections() lists, useConnection(name) resolves one.
import { useQueries, useQuery, type QueryClient } from "@tanstack/react-query";
import { request } from "@/lib/request";
import type { ConnectionOption } from "@/lib/metadata/connection-option";
import { CONNECTIONS_QUERY_KEY, connectionListKey, connectionByNameKey } from "@/lib/query-keys";
import { config } from "@/config/client";

export type { ConnectionOption };

// Only connection mutations change this, and they invalidate explicitly.
const CONNECTIONS_STALE_TIME_MS = 60 * 60_000;

const NO_DATA: ConnectionOption[] = [];
export interface UseConnectionsOptions {
  term?: string;
  tags?: string[];
  limit?: number;
  enabled?: boolean;
}

/**
 * The default call is the one the authenticated layout seeds, so it never
 * fetches. Every list of connections must go through here — a call site that
 * builds its own ["connections", ...] key and fetches /api/connections again
 * misses that hydration and costs a round trip on boot.
 */
export function useConnections({
  term = "",
  tags = [],
  limit = config.DEFAULT_PAGE_SIZE,
  enabled = true,
}: UseConnectionsOptions = {}) {
  const result = useQuery<ConnectionOption[]>({
    queryKey: connectionListKey(term, tags, limit),
    queryFn: ({ signal }) =>
      request<ConnectionOption[]>("/api/connections", { params: { q: term, tags, limit }, signal }),
    enabled,
    staleTime: CONNECTIONS_STALE_TIME_MS,
  });

  return { ...result, data: result.data ?? NO_DATA };
}

/**
 * Null once resolved and absent — deleted or unreadable, the route doesn't say which.
 *
 * Not `useConnections().data?.find(...)`: a page can't answer this for a
 * connection sorting past the page size.
 */
async function fetchConnectionByName(name: string, signal?: AbortSignal): Promise<ConnectionOption | null> {
  const res = await fetch(`/api/connections/${encodeURIComponent(name)}`, { signal });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("Failed to load connection");
  return res.json();
}

export function useConnection(name: string | undefined) {
  const query = useQuery<ConnectionOption | null>({
    queryKey: connectionByNameKey(name ?? ""),
    queryFn: ({ signal }) => fetchConnectionByName(name!, signal),
    enabled: !!name,
    staleTime: CONNECTIONS_STALE_TIME_MS,
  });
  return { connection: query.data ?? null, isLoading: query.isLoading, error: query.error as Error | null };
}

/**
 * Resolves several connections by name at once — for a caller that only
 * holds a name list (e.g. from ConnectionScopePicker, which returns names,
 * not full ConnectionOption objects) and needs each one's real engine to
 * build a query itself, regardless of whether that name is still present in
 * whatever page the picker's own search last fetched.
 */
export interface ConnectionLookup {
  byName: Map<string, ConnectionOption>;
  pending: boolean;
}

export function useConnectionLookup(names: string[]): ConnectionLookup {
  const results = useQueries({
    queries: names.map((name) => ({
      queryKey: connectionByNameKey(name),
      queryFn: ({ signal }: { signal: AbortSignal }) => fetchConnectionByName(name, signal),
      staleTime: CONNECTIONS_STALE_TIME_MS,
    })),
  });
  const byName = new Map<string, ConnectionOption>();
  names.forEach((name, i) => {
    const data = results[i]?.data;
    if (data) byName.set(name, data);
  });
  return { byName, pending: results.some((r) => r.isPending) };
}

export function useConnectionsByName(names: string[]): Map<string, ConnectionOption> {
  return useConnectionLookup(names).byName;
}

export function invalidateConnections(qc: QueryClient) {
  return qc.invalidateQueries({ queryKey: CONNECTIONS_QUERY_KEY });
}
