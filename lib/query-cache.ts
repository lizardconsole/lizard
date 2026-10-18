import { sha256 } from "@/lib/hash";
import { LRUCache } from "lru-cache";
import type { QueryRequest, QueryResult } from "@/lib/types";
import { cache } from "@/lib/cache";

interface SharedQueryResult {
  result: QueryResult;
  expiresAt: number;
}

const localCache = new LRUCache<string, QueryResult>({
  max: 500,
  ttl: 60 * 60_000,
});

function cacheKey(key: string): string {
  return `query:${sha256(key)}`;
}

export function cacheKeyFor(
  req: Pick<QueryRequest, "target" | "connections" | "sql" | "dialect" | "params" | "maxRows">,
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
  });
}

export async function getCached(key: string): Promise<QueryResult | null> {
  const local = localCache.get(key);
  if (local) return local;
  const remote = await cache.get<SharedQueryResult>(cacheKey(key)).catch(() => undefined);
  const remainingMs = remote ? remote.expiresAt - Date.now() : 0;
  if (!remote || remainingMs <= 0) return null;
  localCache.set(key, remote.result, { ttl: remainingMs });
  return remote.result;
}

export function setCached(key: string, result: QueryResult, ttlSeconds: number): void {
  const ttlMs = ttlSeconds * 1000;
  localCache.set(key, result, { ttl: ttlMs });
  const shared: SharedQueryResult = { result, expiresAt: Date.now() + ttlMs };
  void cache.set(cacheKey(key), shared, ttlMs).catch(() => {});
}
