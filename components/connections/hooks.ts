"use client";

import { useMemo } from "react";
import { useQueries, useQuery, type QueryClient } from "@tanstack/react-query";
import { request } from "@/lib/request";
import type { ConnectionOption } from "@/lib/metadata/connection";
import type { AbortOptions, DbEngine } from "@/lib/types";
import { CONNECTIONS_QUERY_KEY, connectionListKey, connectionByNameKey } from "@/lib/query-keys";
import { config } from "@/config/client";
import { EMPTY_ARRAY } from "@/lib/empty";

export type { ConnectionOption };

const CONNECTIONS_STALE_TIME_MS = 60 * 60_000;

export interface UseConnectionsOptions {
  term?: string;
  tags?: string[];
  limit?: number;
  engine?: DbEngine | null;
  enabled?: boolean;
}

export function useConnections({
  term = "",
  tags = [],
  limit = config.DEFAULT_PAGE_SIZE,
  engine = null,
  enabled = true,
}: UseConnectionsOptions = {}) {
  const result = useQuery<ConnectionOption[]>({
    queryKey: connectionListKey(term, tags, limit, engine),
    queryFn: ({ signal }) => request<ConnectionOption[]>("/api/connections", { params: { q: term, tags, limit, engine }, signal }),
    enabled,
    staleTime: CONNECTIONS_STALE_TIME_MS,
  });

  return { ...result, data: result.data ?? EMPTY_ARRAY };
}

async function fetchConnectionByName(name: string, signal: AbortSignal | undefined): Promise<ConnectionOption | null> {
  const res = await fetch(`/api/connections/${encodeURIComponent(name)}`, { signal: signal ?? null });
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

export interface ConnectionLookup {
  byName: Map<string, ConnectionOption>;
  pending: boolean;
}

export function useConnectionLookup(names: string[]): ConnectionLookup {
  const results = useQueries({
    queries: names.map((name) => ({
      queryKey: connectionByNameKey(name),
      queryFn: ({ signal }: AbortOptions) => fetchConnectionByName(name, signal),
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

export function useConnectionNames(ids: string[]): ReadonlyMap<string, string> {
  const { byName } = useConnectionLookup(ids);
  const pairs = ids.flatMap((id) => {
    const name = byName.get(id)?.name;
    return name ? [`${id}\t${name}`] : [];
  });
  const key = pairs.join("\n");
  return useMemo(() => new Map(key ? key.split("\n").map((pair) => pair.split("\t") as [string, string]) : []), [key]);
}

export function invalidateConnections(qc: QueryClient) {
  return qc.invalidateQueries({ queryKey: CONNECTIONS_QUERY_KEY });
}
