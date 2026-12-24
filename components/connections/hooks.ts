"use client";

import { useMemo } from "react";
import { useQueries, useQuery, type QueryClient } from "@tanstack/react-query";
import { request } from "@/lib/request";
import type { ConnectionOption } from "@/lib/metadata/connection";
import type { AbortOptions, ConnectionTeam, DBEngine, GrantingTeam } from "@/lib/types";
import { CONNECTIONS_QUERY_KEY, connectionListKey, connectionByNameKey } from "@/lib/query-keys";
import { config } from "@/config/client";
import { EMPTY_ARRAY } from "@/lib/empty";

export type { ConnectionOption };

const CONNECTIONS_STALE_TIME_MS = 60 * 60_000;

export interface UseConnectionsOptions {
  term?: string;
  tags?: string[];
  limit?: number;
  engine?: DBEngine | null;
  team?: string | null;
  enabled?: boolean;
}

export function useConnections({
  term = "",
  tags = [],
  limit = config.DEFAULT_PAGE_SIZE,
  engine = null,
  team = null,
  enabled = true,
}: UseConnectionsOptions = {}) {
  const result = useQuery<ConnectionOption[]>({
    queryKey: connectionListKey(term, tags, limit, engine, team),
    queryFn: ({ signal }) => request<ConnectionOption[]>("/api/connections", { params: { q: term, tags, limit, engine, team }, signal }),
    enabled,
    staleTime: CONNECTIONS_STALE_TIME_MS,
  });

  return { ...result, data: result.data ?? EMPTY_ARRAY };
}

const TEAM_GRANTS_STALE_TIME_MS = 60_000;

export function useConnectionTeams(connectionIds: string[]): Record<string, ConnectionTeam[]> {
  const ids = connectionIds.toSorted();
  const { data } = useQuery<Record<string, ConnectionTeam[]>>({
    queryKey: [...CONNECTIONS_QUERY_KEY, "team-grants", ids],
    queryFn: ({ signal }) => request<Record<string, ConnectionTeam[]>>("/api/connections/team-grants", { params: { ids }, signal }),
    enabled: ids.length > 0,
    staleTime: TEAM_GRANTS_STALE_TIME_MS,
  });
  return data ?? EMPTY_TEAM_GRANTS;
}

const EMPTY_TEAM_GRANTS: Record<string, ConnectionTeam[]> = {};

export function useGrantingTeam(id: string | null): GrantingTeam | null {
  const { data } = useQuery<GrantingTeam[]>({
    queryKey: [...CONNECTIONS_QUERY_KEY, "granting-team", id],
    queryFn: ({ signal }) => request<GrantingTeam[]>("/api/connections/teams", { params: { id }, signal }),
    enabled: !!id,
    staleTime: TEAM_GRANTS_STALE_TIME_MS,
  });
  return data?.[0] ?? null;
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
