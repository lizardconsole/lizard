import { genKey, type KeyInput } from "../gen-key";
import { keyv } from "./keyv";

export { parseCacheUrl, type CacheConfig } from "./config";
export { keyv, cacheConfig } from "./keyv";
export { redis } from "./redis";

export type CacheCallback<T> = () => T | Promise<T>;
export type CacheKey = KeyInput;

export interface CachedOptions {
  /** Time to live in seconds */
  ttl?: number;
}

/**
 * for general purpose caching
 */
export async function cached<T>(key: CacheKey, callback: CacheCallback<T>, options?: CachedOptions): Promise<T> {
  const finalKey = genKey(key);
  let value = await keyv.get<T>(finalKey);
  if (value === undefined) {
    value = await callback();
    const ttlMs = options?.ttl !== undefined ? options.ttl * 1000 : undefined;
    await keyv.set(finalKey, value, ttlMs);
  }
  return value as T;
}
