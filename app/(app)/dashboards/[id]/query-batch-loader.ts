"use client";

import { request } from "@/lib/request";
import { config } from "@/config/client";
import type { QueryDialect, QueryResult, QueryTarget } from "@/lib/types";

interface QuerySpec {
  target: QueryTarget;
  connections: string[];
  sql: string;
  dialect: QueryDialect;
  cacheSeconds?: number;
}

interface BatchResultItem {
  id: string;
  result?: QueryResult;
  error?: string;
}

interface PendingItem {
  spec: QuerySpec;
  signal: AbortSignal | undefined;
  resolve(r: QueryResult): void;
  reject(e: unknown): void;
}

export interface LoadQueryOptions {
  signal?: AbortSignal;
}

const BATCH_WINDOW_MS = 10;

let pending: PendingItem[] = [];
let scheduled = false;

interface BatchDoneEvent {
  type: "done";
}

type BatchEvent = BatchResultItem | BatchDoneEvent;

function schedule() {
  if (scheduled) return;
  scheduled = true;
  setTimeout(flush, BATCH_WINDOW_MS);
}

function flush() {
  const batch = pending;
  pending = [];
  scheduled = false;
  if (batch.length === 0) return;

  const groups = Map.groupBy(batch, (item, i) =>
    item.spec.target === "federated" ? `federated:${i}` : `single:${item.spec.connections[0]}`,
  );
  const maxPerBatch = Math.max(1, config.QUERY_BATCH_MAX);
  for (const group of groups.values()) {
    for (let i = 0; i < group.length; i += maxPerBatch) {
      runGroup(group.slice(i, i + maxPerBatch));
    }
  }
}

async function runGroup(group: PendingItem[]) {
  const queries = group.map((item, i) => ({ id: String(i), ...item.spec }));
  const controller = new AbortController();
  let waiting = group.length;
  for (const item of group) {
    item.signal?.addEventListener(
      "abort",
      () => {
        if (--waiting === 0) controller.abort(item.signal?.reason);
      },
      { once: true },
    );
  }
  const unsettled = new Map(group.map((item, i) => [String(i), item]));
  try {
    for await (const event of request.sse.post<BatchEvent>("/api/query/batch", { queries }, { signal: controller.signal })) {
      if (!("id" in event)) continue;
      const item = unsettled.get(event.id);
      if (!item) continue;
      unsettled.delete(event.id);
      if (event.error) item.reject(new Error(event.error));
      else item.resolve(event.result!);
    }
    for (const item of unsettled.values()) item.reject(new Error("Missing result"));
  } catch (e) {
    for (const item of unsettled.values()) item.reject(e);
  }
}

export function loadQuery(spec: QuerySpec, { signal }: LoadQueryOptions): Promise<QueryResult> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const item: PendingItem = { spec, signal, resolve, reject };
    pending.push(item);
    schedule();
    signal?.addEventListener(
      "abort",
      () => {
        const idx = pending.indexOf(item);
        if (idx !== -1) pending.splice(idx, 1);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}
