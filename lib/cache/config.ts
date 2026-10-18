import { tmpdir } from "node:os";
import path from "node:path";
import { CACHE_URL } from "@/config";
import { joinRuntimePath, resolveFromCwd } from "@/lib/resolve-path";

export interface CacheConfig {
  kind: "sqlite" | "redis";
  uri: string;
}

const SQLITE_PREFIX = "sqlite://";

function sqliteConfig(location: string): CacheConfig {
  if (!location) throw new Error("LIZARD_CACHE_URL sqlite:// path is empty");
  return { kind: "sqlite", uri: resolveFromCwd(location) };
}

export function parseCacheUrl(raw: string): CacheConfig {
  const value = raw.trim();
  if (value.startsWith(SQLITE_PREFIX)) return sqliteConfig(decodeURIComponent(value.slice(SQLITE_PREFIX.length)));
  if (value.startsWith("redis://") || value.startsWith("rediss://")) return { kind: "redis", uri: value };
  throw new Error("LIZARD_CACHE_URL must start with sqlite://, redis:// or rediss://");
}

export const cacheConfig = parseCacheUrl(CACHE_URL);

export const cacheDirectory = cacheConfig.kind === "sqlite" ? path.dirname(cacheConfig.uri) : joinRuntimePath(tmpdir(), "lizard-cache");
