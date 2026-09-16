"use client";

import { request } from "@/lib/request";
import { config } from "@/config/client";
import type { QueryResult, QueryTarget, SqlDialect } from "@/lib/types";

interface QuerySpec {
  target: QueryTarget;
  connections: string[];
  sql: string;
  dialect: SqlDialect;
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
  resolve: (r: QueryResult) => void;
  reject: (e: unknown) => void;
}

const BATCH_WINDOW_MS = 10;

let pending: PendingItem[] = [];
let scheduled = false;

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

  const groups = new Map<string, PendingItem[]>();
  batch.forEach((item, i) => {
    const key = item.spec.target === "federated" ? `federated:${i}` : `single:${item.spec.connections[0]}`;
    const group = groups.get(key) ?? [];
    group.push(item);
    groups.set(key, group);
  });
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
  try {
    const res = await request.post<{ results: BatchResultItem[] }>(
      "/api/query/batch",
      { queries },
      { signal: controller.signal },
    );
    const byId = new Map(res.results.map((r) => [r.id, r]));
    group.forEach((item, i) => {
      const r = byId.get(String(i));
      if (!r) item.reject(new Error("Missing result"));
      else if (r.error) item.reject(new Error(r.error));
      else item.resolve(r.result!);
    });
  } catch (e) {
    group.forEach((item) => item.reject(e));
  }
}

export function loadQuery(spec: QuerySpec, { signal }: { signal?: AbortSignal }): Promise<QueryResult> {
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
