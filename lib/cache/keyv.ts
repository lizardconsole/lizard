import { mkdirSync } from "node:fs";
import path from "node:path";
import Keyv from "keyv";
import KeyvSqlite from "@keyv/sqlite";
import KeyvRedis from "@keyv/redis";

import { APP_NAME } from "@/lib/brand";
import { createGlobal } from "@/lib/global";
import { lower } from "@/lib/str";
import { logger } from "@/lib/logger";
import { cacheConfig, type CacheConfig } from "./config";

export function createKeyvStore(config: CacheConfig) {
  if (config.kind === "sqlite") {
    mkdirSync(path.dirname(config.uri), { recursive: true });
    return new KeyvSqlite({
      uri: "sqlite://" + config.uri,
      table: "cache",
      busyTimeout: 10000,
      wal: true,
    });
  }

  if (config.kind === "redis") {
    return new KeyvRedis(config.uri);
  }

  throw new Error("Unknown cache");
}

export const cache = createGlobal("cache.keyv", () => {
  const keyv = new Keyv({ store: createKeyvStore(cacheConfig), namespace: lower(APP_NAME) });
  keyv.on("error", (err: unknown) => logger.warn({ err }, "cache store error"));
  return keyv;
});
