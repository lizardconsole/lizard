import { sha256 } from "@/lib/hash";
import { genKey, type KeyInput } from "../gen-key";
import { cache } from "./keyv";

export { parseCacheUrl, cacheConfig, cacheDirectory, type CacheConfig } from "./config";
export { cache, cacheNamespace } from "./keyv";
export { redis } from "./redis";

export type CacheCallback<T> = () => T | Promise<T>;
export type CacheKey = KeyInput;

export interface CachedOptions {
  ttl?: number;
}

export function hashKey(...parts: unknown[]): string {
  return sha256(JSON.stringify(parts));
}

function ttlMs(options: CachedOptions | undefined): number | undefined {
  return options?.ttl === undefined ? undefined : options.ttl * 1000;
}

export async function cached<T>(key: CacheKey, callback: CacheCallback<T>, options?: CachedOptions): Promise<T> {
  const value = await cache.get<T>(genKey(key));
  return value === undefined ? cached.revalidate(key, callback, options) : value;
}

export namespace cached {
  export async function revalidate<T>(key: CacheKey, callback: CacheCallback<T>, options?: CachedOptions): Promise<T> {
    const value = await callback();
    await cache.set(genKey(key), value, ttlMs(options));
    return value;
  }

  export async function invalidate(key: CacheKey): Promise<void> {
    await cache.delete(genKey(key));
  }
}
