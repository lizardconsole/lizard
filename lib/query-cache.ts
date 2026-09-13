import { LRUCache } from "lru-cache";
import type { QueryRequest, QueryResult } from "@/lib/types";

const cache = new LRUCache<string, QueryResult>({
  max: 500,
  ttl: 60 * 60_000,
});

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

export function getCached(key: string): QueryResult | null {
  return cache.get(key) ?? null;
}

export function setCached(key: string, result: QueryResult, ttlSeconds: number): void {
  cache.set(key, result, { ttl: ttlSeconds * 1000 });
}
