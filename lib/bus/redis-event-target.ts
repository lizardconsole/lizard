"server only";

import type { Redis } from "ioredis";
import type { AbortOptions } from "@/lib/types";

import { redis } from "@/lib/cache";
import { Channel } from "@/lib/channel";
import { logger } from "@/lib/logger";
import { v7 } from "@/lib/uuid";

interface BusMessage {
  origin: string;
  channel: string;
  payload: unknown;
}

const REDIS_CHANNEL = "lizard:bus";

export class RedisEventTarget extends EventTarget {
  readonly instanceId = v7();
  #subscriber: Redis | null = null;

  constructor() {
    super();
    if (!redis) return;
    const subscriber = (this.#subscriber = redis.duplicate());
    subscriber.on("error", (err: unknown) => logger.warn({ err }, "redis bus subscriber error"));
    subscriber.on("message", (_channel: string, raw: string) => {
      try {
        const message = JSON.parse(raw) as BusMessage;
        if (message.origin !== this.instanceId) {
          super.dispatchEvent(new CustomEvent(message.channel, { detail: message.payload }));
        }
      } catch (err) {
        logger.warn({ err }, "invalid bus message");
      }
    });
    subscriber.subscribe(REDIS_CHANNEL).catch((err: unknown) => logger.warn({ err }, "redis bus subscribe failed"));
  }

  override dispatchEvent(event: Event): boolean {
    const result = super.dispatchEvent(event);
    if (redis) {
      const payload = event instanceof CustomEvent ? event.detail : undefined;
      const message: BusMessage = { origin: this.instanceId, channel: event.type, payload };
      redis.publish(REDIS_CHANNEL, JSON.stringify(message)).catch((err: unknown) => {
        logger.warn({ err, channel: event.type }, "bus publish failed");
      });
    }
    return result;
  }

  dispatch(event: Event): boolean {
    return this.dispatchEvent(event);
  }

  publish(topic: string, detail: unknown): void {
    this.dispatchEvent(new CustomEvent(topic, { detail }));
  }

  async *listen<T>(topics: string[], { signal }: AbortOptions): AsyncGenerator<T> {
    const channel = new Channel<T>();
    const onEvent = (e: Event) => channel.push((e as CustomEvent<T>).detail);
    const onAbort = () => channel.end();
    for (const topic of topics) this.addEventListener(topic, onEvent);
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort);
    try {
      yield* channel;
    } finally {
      signal.removeEventListener("abort", onAbort);
      for (const topic of topics) this.removeEventListener(topic, onEvent);
    }
  }

  disconnect(): void {
    if (this.#subscriber) {
      this.#subscriber.disconnect();
      this.#subscriber = null;
    }
  }
}
