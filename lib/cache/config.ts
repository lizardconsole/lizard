import { resolveFromCwd } from "@/lib/resolve-path";

export interface FileCacheConfig {
  kind: "file";
  root: string;
}

export interface RedisCacheConfig {
  kind: "redis";
  url: string;
}

export type CacheConfig = FileCacheConfig | RedisCacheConfig;

const FILE_PREFIX = "file://";

export function parseCacheUrl(raw: string): CacheConfig {
  const value = raw.trim();
  if (value.startsWith(FILE_PREFIX)) {
    const location = decodeURIComponent(value.slice(FILE_PREFIX.length));
    if (!location) throw new Error("LIZARD_CACHE_URL file:// location is empty");
    return { kind: "file", root: resolveFromCwd(location) };
  }
  if (value.startsWith("redis://") || value.startsWith("rediss://")) return { kind: "redis", url: value };
  throw new Error("LIZARD_CACHE_URL must start with file://, redis:// or rediss://");
}
