import { RateLimiterMemory, RateLimiterRedis, RateLimiterRes } from "rate-limiter-flexible";
import { APP_REQUESTS_PER_MINUTE } from "@/config";
import { APP_SLUG } from "@/lib/brand";
import { redis } from "@/lib/cache/redis";
import { CrudError } from "@/lib/errors";
import { createGlobal } from "@/lib/global";

const WINDOW_SECONDS = 60;

const limiter = createGlobal("auth.app-requests", () => {
  const limit = { points: APP_REQUESTS_PER_MINUTE, duration: WINDOW_SECONDS };
  const local = new RateLimiterMemory(limit);
  if (!redis) return local;
  return new RateLimiterRedis({ ...limit, storeClient: redis, keyPrefix: `${APP_SLUG}:app-requests`, insuranceLimiter: local });
});

export async function countAppRequest(appId: string): Promise<void> {
  try {
    await limiter.consume(appId);
  } catch (e) {
    if (!(e instanceof RateLimiterRes)) throw e;
    const seconds = Math.ceil(e.msBeforeNext / 1000);
    throw new CrudError(`This app is limited to ${APP_REQUESTS_PER_MINUTE} requests a minute. Try again in ${seconds} seconds.`, 429);
  }
}
