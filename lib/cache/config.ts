import { tmpdir } from "node:os";
import path from "node:path";
import { CACHE_URL } from "@/config";
import { joinRuntimePath } from "@/lib/resolve-path";

export interface CacheConfig {
  kind: "sqlite" | "redis";
  uri: string;
}

export function parseCacheUrl(url: URL): CacheConfig {
  if (url.protocol === "sqlite:") {
    if (url.pathname === "" || url.pathname === "/") throw new Error("LIZARD_CACHE_URL sqlite:// path is empty");
    return { kind: "sqlite", uri: decodeURIComponent(url.pathname) };
  }
  if (url.protocol === "redis:" || url.protocol === "rediss:") return { kind: "redis", uri: url.href };
  throw new Error("LIZARD_CACHE_URL must start with sqlite://, redis:// or rediss://");
}

export const cacheConfig = parseCacheUrl(CACHE_URL);

export const cacheDirectory = cacheConfig.kind === "sqlite" ? path.dirname(cacheConfig.uri) : joinRuntimePath(tmpdir(), "lizard-cache");
