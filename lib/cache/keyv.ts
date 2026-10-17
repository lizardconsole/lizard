import { statSync } from "node:fs";
import path from "node:path";
import Keyv from "keyv";
import KeyvSqlite from "@keyv/sqlite";
import KeyvRedis from "@keyv/redis";

import { CACHE_URL } from "@/config";
import { createGlobal } from "@/lib/global";
import { parseCacheUrl, type CacheConfig } from "./config";

export const cacheConfig = parseCacheUrl(CACHE_URL);

function getSqlitePath(root: string): string {
  try {
    if (statSync(root).isDirectory()) {
      return path.join(root, "cache.sqlite");
    }
  } catch {
    if (!root.endsWith(".sqlite") && !root.endsWith(".db")) {
      return path.join(root, "cache.sqlite");
    }
  }
  return root;
}

export function createKeyvStore(config: CacheConfig) {
  if (config.kind === "file") {
    const sqlitePath = getSqlitePath(config.root);
    return new KeyvSqlite({
      uri: "sqlite://" + sqlitePath,
      table: "cache",
      busyTimeout: 10000,
      wal: true,
    });
  }

  if (config.kind === "redis") {
    return new KeyvRedis(config.url);
  }

  throw new Error("Unknown cache");
}

export const keyv = createGlobal("cache.keyv", () => new Keyv({ store: createKeyvStore(cacheConfig) }));
