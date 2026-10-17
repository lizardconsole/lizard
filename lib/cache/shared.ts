import { logger } from "@/lib/logger";
import { cacheStore } from "./index";

const PREFIX = "lizard:shared:";
const SCAN_COUNT = 200;

export function hasSharedCache(): boolean {
  return cacheStore().redis !== null;
}

export async function sharedGet<T>(key: string): Promise<T | null> {
  const redis = cacheStore().redis;
  if (!redis) return null;
  try {
    const raw = await redis.get(PREFIX + key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch (err) {
    logger.warn({ err, key }, "shared cache read failed");
    return null;
  }
}

export async function sharedSet(key: string, value: unknown, ttlSeconds: number): Promise<void> {
  const redis = cacheStore().redis;
  if (!redis) return;
  try {
    await redis.set(PREFIX + key, JSON.stringify(value), "EX", Math.max(1, Math.ceil(ttlSeconds)));
  } catch (err) {
    logger.warn({ err, key }, "shared cache write failed");
  }
}

export async function sharedDelete(key: string): Promise<void> {
  const redis = cacheStore().redis;
  if (!redis) return;
  await redis.del(PREFIX + key).catch((err) => logger.warn({ err, key }, "shared cache delete failed"));
}

export async function sharedDeletePrefix(prefix: string): Promise<void> {
  const redis = cacheStore().redis;
  if (!redis) return;
  try {
    let cursor = "0";
    do {
      const [next, keys] = await redis.scan(cursor, "MATCH", `${PREFIX}${prefix}*`, "COUNT", SCAN_COUNT);
      if (keys.length > 0) await redis.del(...keys);
      cursor = next;
    } while (cursor !== "0");
  } catch (err) {
    logger.warn({ err, prefix }, "shared cache prefix delete failed");
  }
}
