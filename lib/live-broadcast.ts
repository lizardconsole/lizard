import type { LiveEvent, LiveRowEvent } from "@/lib/types";
import { emitBus, onBus } from "@/lib/cache/bus";
import { createGlobal } from "@/lib/global";

type Listener = (event: LiveEvent) => void;

interface LiveMessage {
  topic: string;
  event: LiveEvent;
}

const LIVE_CHANNEL = "live";

const topics = createGlobal("live.topics", () => new Map<string, Set<Listener>>());

function deliver({ topic, event }: LiveMessage): void {
  for (const listener of topics.get(topic) ?? []) listener(event);
}

createGlobal("live.bus", () => onBus<LiveMessage>(LIVE_CHANNEL, deliver));

export function subscribe(topic: string, listener: Listener): () => void {
  const set = topics.get(topic) ?? new Set<Listener>();
  topics.set(topic, set.add(listener));
  return () => {
    set.delete(listener);
    if (set.size === 0) topics.delete(topic);
  };
}

export function publish(topic: string, event: LiveEvent): void {
  emitBus(LIVE_CHANNEL, { topic, event } satisfies LiveMessage);
}

export function rowTopic(connectionId: string, schema: string, table: string): string {
  return JSON.stringify(["row", connectionId, schema, table]);
}

export function commentTopic(connectionId: string, schema: string, table: string, pkKey: string): string {
  return JSON.stringify(["comment", connectionId, schema, table, pkKey]);
}

export function publishRowEvent(connectionId: string, schema: string, table: string, event: LiveRowEvent): void {
  publish(rowTopic(connectionId, schema, table), event);
}
