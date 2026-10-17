import type { Redis } from "ioredis";
import { createGlobal } from "@/lib/global";
import { logger } from "@/lib/logger";
import { v7 } from "@/lib/uuid";
import { cacheStore } from "./index";

type BusHandler = (payload: unknown) => void;

interface BusMessage {
  origin: string;
  channel: string;
  payload: unknown;
}

interface BusState {
  instanceId: string;
  handlers: Map<string, Set<BusHandler>>;
  subscriber: Redis | null;
}

const REDIS_CHANNEL = "lizard:bus";

const state = createGlobal<BusState>("cache.bus", () => ({ instanceId: v7(), handlers: new Map(), subscriber: null }));

function deliver(channel: string, payload: unknown): void {
  for (const handler of state.handlers.get(channel) ?? []) {
    try {
      handler(payload);
    } catch (err) {
      logger.warn({ err, channel }, "bus handler failed");
    }
  }
}

function ensureSubscriber(): void {
  const redis = cacheStore().redis;
  if (!redis || state.subscriber) return;
  const subscriber = (state.subscriber = redis.duplicate());
  subscriber.on("error", (err) => logger.warn({ err }, "redis bus subscriber error"));
  subscriber.on("message", (_channel, raw) => {
    try {
      const message = JSON.parse(raw) as BusMessage;
      if (message.origin !== state.instanceId) deliver(message.channel, message.payload);
    } catch (err) {
      logger.warn({ err }, "invalid bus message");
    }
  });
  subscriber.subscribe(REDIS_CHANNEL).catch((err) => logger.warn({ err }, "redis bus subscribe failed"));
}

export function onBus<T>(channel: string, handler: (payload: T) => void): () => void {
  const set = state.handlers.get(channel) ?? new Set<BusHandler>();
  state.handlers.set(channel, set.add(handler as BusHandler));
  ensureSubscriber();
  return () => set.delete(handler as BusHandler);
}

export function emitBus(channel: string, payload: unknown): void {
  deliver(channel, payload);
  const redis = cacheStore().redis;
  if (!redis) return;
  const message: BusMessage = { origin: state.instanceId, channel, payload };
  redis.publish(REDIS_CHANNEL, JSON.stringify(message)).catch((err) => logger.warn({ err, channel }, "bus publish failed"));
}

export function busInstanceId(): string {
  return state.instanceId;
}
