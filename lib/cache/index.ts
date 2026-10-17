import { CACHE_URL, FILE_CACHE_TTL_SECONDS } from "@/config";
import { createGlobal } from "@/lib/global";
import { logger } from "@/lib/logger";
import { createCacheStore, type CacheStore } from "./factory";

export { parseCacheUrl, type CacheConfig } from "./config";
export type { CacheStore } from "./factory";

export function cacheStore(): CacheStore {
  return createGlobal("cache-store", function create() {
    return createCacheStore({
      url: CACHE_URL,
      ttlSeconds: FILE_CACHE_TTL_SECONDS,
      onError: (err) => logger.warn({ err }, "redis cache error"),
    });
  });
}
