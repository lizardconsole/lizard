import { sha256 } from "@/lib/hash";
import { LRUCache } from "lru-cache";
import type { QueryRequest, QueryResult } from "@/lib/types";
import { cache } from "@/lib/cache";
import { QUERY_STALE_SECONDS } from "@/config";

interface SharedQueryResult {
  result: QueryResult;
  freshUntil: number;
  staleUntil: number;
}

export interface CachedQueryResult {
  result: QueryResult;
  stale: boolean;
}

const localCache = new LRUCache<string, SharedQueryResult>({ max: 500 });

function cacheKey(key: string): string {
  return `query:${sha256(key)}`;
}

export function cacheKeyFor(
  req: Pick<QueryRequest, "target" | "connections" | "sql" | "dialect" | "params" | "maxRows" | "shape">,
  connectionIds?: string[],
  timezone?: string,
): string {
  return JSON.stringify({
    target: req.target,
    connections: connectionIds ?? req.connections,
    sql: req.sql,
    dialect: req.dialect,
    timezone,
    params: req.params,
    maxRows: req.maxRows,
    shape: req.shape,
  });
}

async function readEntry(key: string): Promise<SharedQueryResult | undefined> {
  const local = localCache.get(key);
  if (local) return local;
  const remote = await cache.get<SharedQueryResult>(cacheKey(key)).catch(() => undefined);
  const remainingMs = remote ? remote.staleUntil - Date.now() : 0;
  if (!remote || remainingMs <= 0) return undefined;
  localCache.set(key, remote, { ttl: remainingMs });
  return remote;
}

export async function getCached(key: string): Promise<CachedQueryResult | null> {
  const entry = await readEntry(key);
  const now = Date.now();
  if (!entry || now >= entry.staleUntil) return null;
  return { result: entry.result, stale: now >= entry.freshUntil };
}

export function setCached(key: string, result: QueryResult, ttlSeconds: number): void {
  const ttlMs = (ttlSeconds + QUERY_STALE_SECONDS) * 1000;
  const freshUntil = Date.now() + ttlSeconds * 1000;
  const entry: SharedQueryResult = { result, freshUntil, staleUntil: freshUntil + QUERY_STALE_SECONDS * 1000 };
  localCache.set(key, entry, { ttl: ttlMs });
  void cache.set(cacheKey(key), entry, ttlMs).catch(() => {});
}
