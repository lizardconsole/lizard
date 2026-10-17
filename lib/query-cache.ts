import { createHash } from "node:crypto";
import { LRUCache } from "lru-cache";
import type { QueryRequest, QueryResult } from "@/lib/types";
import { sharedGet, sharedSet } from "@/lib/cache/shared";

interface SharedQueryResult {
  result: QueryResult;
  expiresAt: number;
}

const cache = new LRUCache<string, QueryResult>({
  max: 500,
  ttl: 60 * 60_000,
});

function sharedKey(key: string): string {
  return `query:${createHash("sha256").update(key).digest("hex")}`;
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
  const local = cache.get(key);
  if (local) return local;
  const shared = await sharedGet<SharedQueryResult>(sharedKey(key));
  const remainingMs = shared ? shared.expiresAt - Date.now() : 0;
  if (!shared || remainingMs <= 0) return null;
  cache.set(key, shared.result, { ttl: remainingMs });
  return shared.result;
}

export function setCached(key: string, result: QueryResult, ttlSeconds: number): void {
  cache.set(key, result, { ttl: ttlSeconds * 1000 });
  void sharedSet(sharedKey(key), { result, expiresAt: Date.now() + ttlSeconds * 1000 } satisfies SharedQueryResult, ttlSeconds);
}
