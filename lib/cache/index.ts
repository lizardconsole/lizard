import { hashKey } from "@tanstack/react-query";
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

async function readCache<T>(key: string): Promise<T | undefined> {
  try {
    return await cache.get<T>(key);
  } catch (err) {
    logger.warn({ err, key }, "cache read failed");
    return undefined;
  }
}

export async function cached<T>(key: CacheKey, callback: CacheCallback<T>, options?: CachedOptions<T>): Promise<T> {
  const value = await readCache<T>(hashKey(key));
  return value === undefined ? cached.revalidate(key, callback, options) : value;
}

export namespace cached {
  export async function revalidate<T>(key: CacheKey, callback: CacheCallback<T>, options?: CachedOptions<T>): Promise<T> {
    const value = await callback();
    const ttl = options?.ttl;
    try {
      await cache.set(hashKey(key), value, typeof ttl === "function" ? ttl(value) : ttl);
    } catch (err) {
      logger.warn({ err, key: hashKey(key) }, "cache write failed");
    }
    return value;
  }

  export async function invalidate(key: CacheKey): Promise<void> {
    try {
      await cache.delete(hashKey(key));
    } catch (err) {
      logger.warn({ err, key: hashKey(key) }, "cache delete failed");
    }
  }
}
