import type { Redis } from "ioredis";
import { Semaphore } from "@/lib/federation/semaphore";
import { logger } from "@/lib/logger";
import { v7 } from "@/lib/uuid";
import { redis } from "./redis";

export interface PermitSemaphore {
  acquire(signal: AbortSignal): Promise<() => void>;
}

const KEY_PREFIX = "lizard:semaphore:";
const LEASE_MS = 60_000;
const RENEW_MS = 20_000;
const MIN_POLL_MS = 25;
const MAX_POLL_MS = 250;

const ACQUIRE_SCRIPT = `
redis.call("ZREMRANGEBYSCORE", KEYS[1], "-inf", ARGV[1])
if redis.call("ZCARD", KEYS[1]) < tonumber(ARGV[2]) then
  redis.call("ZADD", KEYS[1], ARGV[3], ARGV[4])
  redis.call("PEXPIRE", KEYS[1], ARGV[5])
  return 1
end
return 0
`;

const ABORTED = "Aborted while waiting for a permit";

function delay(ms: number, signal: AbortSignal): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  const onAbort = () => {
    clearTimeout(timer);
    reject(new Error(ABORTED));
  };
  const timer = setTimeout(() => {
    signal.removeEventListener("abort", onAbort);
    resolve();
  }, ms);
  signal.addEventListener("abort", onAbort, { once: true });
  return promise;
}

class RedisSemaphore implements PermitSemaphore {
  readonly #redis: Redis;
  readonly #key: string;
  readonly #max: number;
  readonly #local: PermitSemaphore;

  constructor(redis: Redis, name: string, max: number) {
    this.#redis = redis;
    this.#key = KEY_PREFIX + name;
    this.#max = max;
    this.#local = new Semaphore(max);
  }

  async #tryAcquire(token: string): Promise<boolean> {
    const now = Date.now();
    return (await this.#redis.eval(ACQUIRE_SCRIPT, 1, this.#key, now, this.#max, now + LEASE_MS, token, LEASE_MS * 2)) === 1;
  }

  async acquire(signal: AbortSignal): Promise<() => void> {
    const token = v7();
    try {
      for (let wait = MIN_POLL_MS; !(await this.#tryAcquire(token)); wait = Math.min(MAX_POLL_MS, wait * 2)) {
        if (signal.aborted) throw new Error(ABORTED);
        await delay(wait + Math.random() * wait, signal);
      }
    } catch (err) {
      if (signal.aborted) throw err;
      logger.warn({ err, key: this.#key }, "redis semaphore unavailable, using a local permit");
      return this.#local.acquire(signal);
    }
    const renew = setInterval(() => {
      this.#redis.zadd(this.#key, "XX", Date.now() + LEASE_MS, token).catch((err) => logger.warn({ err }, "semaphore renew failed"));
    }, RENEW_MS);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      clearInterval(renew);
      this.#redis.zrem(this.#key, token).catch((err) => logger.warn({ err }, "semaphore release failed"));
    };
  }
}

export function createPermitSemaphore(name: string, max: number): PermitSemaphore {
  return redis ? new RedisSemaphore(redis, name, max) : new Semaphore(max);
}
