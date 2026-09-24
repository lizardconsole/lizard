import type { LiveEvent, LiveRowEvent } from "@/lib/types";

type Listener = (event: LiveEvent) => void;

const topics = new Map<string, Set<Listener>>();

export function subscribe(topic: string, listener: Listener): () => void {
  let set = topics.get(topic);
  if (!set) topics.set(topic, (set = new Set()));
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) topics.delete(topic);
  };
}

export function publish(topic: string, event: LiveEvent): void {
  const set = topics.get(topic);
  if (!set) return;
  for (const listener of set) listener(event);
}

export function rowTopic(connectionId: string, schema: string, table: string): string {
  return JSON.stringify(["row", connectionId, schema, table]);
}

export function commentTopic(connectionId: string, schema: string, table: string, pkKey: string): string {
  return JSON.stringify(["comment", connectionId, schema, table, pkKey]);
}

export function publishRowEvent(
  connectionId: string,
  schema: string,
  table: string,
  event: LiveRowEvent,
): void {
  publish(rowTopic(connectionId, schema, table), event);
}
