import { hashKey as queryKeyHash } from "@tanstack/react-query";
import { sha256 } from "@/lib/hash";
import { logger } from "@/lib/logger";
import { cache } from "./keyv";

export { parseCacheUrl, cacheConfig, cacheDirectory, type CacheConfig } from "./config";
export { cache } from "./keyv";
export { cacheNamespace, type CacheNamespace } from "./namespace";
export { redis } from "./redis";

export type CacheCallback<T> = () => T | Promise<T>;
export type CacheKey = readonly unknown[];
export type CacheTtl<T> = number | ((value: T) => number);

export interface CachedOptions<T = unknown> {
  ttl?: CacheTtl<T>;
}

export function hashKey(...parts: unknown[]): string {
  return sha256(JSON.stringify(parts));
}

function ttlMs<T>(options: CachedOptions<T> | undefined, value: T): number | undefined {
  const ttl = options?.ttl;
  if (ttl === undefined) return undefined;
  return (typeof ttl === "function" ? ttl(value) : ttl) * 1000;
}

async function readCache<T>(key: string): Promise<T | undefined> {
  try {
    return await cache.get<T>(key);
  } catch (err) {
    logger.warn({ err, key }, "cache read failed");
    return undefined;
  }
}

export async function cached<T>(key: CacheKey, callback: CacheCallback<T>, options?: CachedOptions<T>): Promise<T> {
  const value = await readCache<T>(queryKeyHash(key));
  return value === undefined ? cached.revalidate(key, callback, options) : value;
}

export namespace cached {
  export async function revalidate<T>(key: CacheKey, callback: CacheCallback<T>, options?: CachedOptions<T>): Promise<T> {
    const value = await callback();
    try {
      await cache.set(queryKeyHash(key), value, ttlMs(options, value));
    } catch (err) {
      logger.warn({ err, key: queryKeyHash(key) }, "cache write failed");
    }
    return value;
  }

  export async function invalidate(key: CacheKey): Promise<void> {
    try {
      await cache.delete(queryKeyHash(key));
    } catch (err) {
      logger.warn({ err, key: queryKeyHash(key) }, "cache delete failed");
    }
  }
}
