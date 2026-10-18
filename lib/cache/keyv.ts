import { mkdirSync } from "node:fs";
import path from "node:path";
import Keyv from "keyv";
import KeyvSqlite from "@keyv/sqlite";
import KeyvRedis from "@keyv/redis";

import { createGlobal } from "@/lib/global";
import { cacheConfig, type CacheConfig } from "./config";

export function createKeyvStore(config: CacheConfig) {
  if (config.kind === "sqlite") {
    mkdirSync(path.dirname(config.root), { recursive: true });
    return new KeyvSqlite({
      uri: "sqlite://" + config.root,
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

export const cache = createGlobal("cache.keyv", () => new Keyv({ store: createKeyvStore(cacheConfig) }));

export function cacheNamespace(namespace: string): Keyv {
  return createGlobal(`cache.keyv.${namespace}`, () => new Keyv({ store: createKeyvStore(cacheConfig), namespace }));
}
