import { Redis } from "ioredis";
import { logger } from "@/lib/logger";
import { cacheConfig } from "./keyv";

export const redis =
  cacheConfig.kind === "redis"
    ? new Redis(cacheConfig.url, { lazyConnect: true, maxRetriesPerRequest: 2 })
    : null;

if (redis) {
  redis.on("error", (err: unknown) => logger.warn({ err }, "redis cache error"));
}
