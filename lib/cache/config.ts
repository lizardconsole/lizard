import { tmpdir } from "node:os";
import path from "node:path";
import { CACHE_URL } from "@/config";
import { resolveFromCwd } from "@/lib/resolve-path";

export interface SqliteCacheConfig {
  kind: "sqlite";
  root: string;
}

export interface RedisCacheConfig {
  kind: "redis";
  url: string;
}

export type CacheConfig = SqliteCacheConfig | RedisCacheConfig;

const SQLITE_PREFIX = "sqlite://";

export function parseCacheUrl(raw: string): CacheConfig {
  const value = raw.trim();
  if (value.startsWith(SQLITE_PREFIX)) {
    const location = decodeURIComponent(value.slice(SQLITE_PREFIX.length));
    if (!location) throw new Error("LIZARD_CACHE_URL sqlite:// path is empty");
    return { kind: "sqlite", root: resolveFromCwd(location) };
  }
  if (value.startsWith("redis://") || value.startsWith("rediss://")) return { kind: "redis", url: value };
  throw new Error("LIZARD_CACHE_URL must start with sqlite://, redis:// or rediss://");
}

export const cacheConfig = parseCacheUrl(CACHE_URL);

export const cacheDirectory = cacheConfig.kind === "sqlite" ? path.dirname(cacheConfig.root) : path.join(tmpdir(), "lizard-cache");
