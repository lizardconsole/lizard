import type { LiveEvent, LiveRowEvent } from "@/lib/types";
import { bus } from "@/lib/bus";
import { invalidateDistinctValues } from "@/lib/data/distinct-values-cache";

type Listener = (event: LiveEvent) => void;

export function subscribe(topic: string, listener: Listener): () => void {
  const handler = (e: Event) => listener((e as CustomEvent<LiveEvent>).detail);
  bus.addEventListener(topic, handler);
  return () => bus.removeEventListener(topic, handler);
}

export function publish(topic: string, event: LiveEvent): void {
  bus.dispatch(new CustomEvent(topic, { detail: event }));
}

export function rowTopic(connectionId: string, schema: string | null, table: string): string {
  return JSON.stringify(["row", connectionId, schema, table]);
}

export function commentTopic(connectionId: string, schema: string | null, table: string, pkKey: string): string {
  return JSON.stringify(["comment", connectionId, schema, table, pkKey]);
}

export function publishRowEvent(connectionId: string, schema: string | null, table: string, event: LiveRowEvent): void {
  invalidateDistinctValues(connectionId, table);
  publish(rowTopic(connectionId, schema, table), event);
}
