import { createHash } from "node:crypto";
import { LRUCache } from "lru-cache";
import type { QueryRequest, QueryResult } from "@/lib/types";
import { keyv } from "@/lib/cache";

const cache = new LRUCache<string, QueryResult>({
  max: 500,
  ttl: 60 * 60_000,
});

function cacheKey(key: string): string {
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
  const remote = await keyv.get<QueryResult>(cacheKey(key));
  if (remote) {
    cache.set(key, remote);
    return remote;
  }
  return null;
}

export function setCached(key: string, result: QueryResult, ttlSeconds: number): void {
  cache.set(key, result, { ttl: ttlSeconds * 1000 });
  void keyv.set(cacheKey(key), result, ttlSeconds * 1000);
}

