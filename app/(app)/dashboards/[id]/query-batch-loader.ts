"use client";

import { request } from "@/lib/request";
import { config } from "@/config/client";
import { variableValues } from "@/lib/dashboard-variables";
import type { DashboardVariable, QueryDialect, QueryResult, QueryTarget } from "@/lib/types";

interface QuerySpec {
  target: QueryTarget;
  connections: string[];
  sql: string;
  dialect: QueryDialect;
  cacheSeconds?: number;
}

export interface SavedPanelRun {
  dashboardId: string;
  panelId: string;
  variables: DashboardVariable[];
}

interface BatchResultItem {
  id: string;
  result?: QueryResult;
  error?: string;
}

interface PendingItem {
  group: string;
  url: string;
  panelId: string | null;
  payload: object;
  extra: object;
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

  const groups = Map.groupBy(batch, (item) => item.group);
  const maxPerBatch = Math.max(1, config.QUERY_BATCH_MAX_SIZE);
  for (const group of groups.values()) {
    for (let i = 0; i < group.length; i += maxPerBatch) {
      runGroup(group.slice(i, i + maxPerBatch));
    }
  }
}

async function runGroup(group: PendingItem[]) {
  const [first] = group;
  if (!first) return;
  const ids = group.map((item, i) => item.panelId ?? String(i));
  const body =
    first.panelId === null
      ? { ...first.extra, queries: group.map((item, i) => ({ id: String(i), ...item.payload })) }
      : { ...first.extra, panels: [...new Set(ids)] };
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
  const unsettled = Map.groupBy(group, (_, i) => ids[i] ?? String(i));
  try {
    for await (const event of request.sse.post<BatchEvent>(first.url, body, { signal: controller.signal })) {
      if (!("id" in event)) continue;
      const items = unsettled.get(event.id);
      if (!items) continue;
      unsettled.delete(event.id);
      for (const item of items) {
        if (event.error) item.reject(new Error(event.error));
        else item.resolve(event.result!);
      }
    }
    for (const item of [...unsettled.values()].flat()) item.reject(new Error("Missing result"));
  } catch (e) {
    for (const item of [...unsettled.values()].flat()) item.reject(e);
  }
}

function enqueue(item: Omit<PendingItem, "signal" | "resolve" | "reject">, { signal }: LoadQueryOptions): Promise<QueryResult> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const queued: PendingItem = { ...item, signal, resolve, reject };
    pending.push(queued);
    schedule();
    signal?.addEventListener(
      "abort",
      () => {
        const idx = pending.indexOf(queued);
        if (idx !== -1) pending.splice(idx, 1);
        reject(signal.reason);
      },
      { once: true },
    );
  });
}

let federatedCount = 0;

export function loadQuery(spec: QuerySpec, options: LoadQueryOptions): Promise<QueryResult> {
  const group = spec.target === "federated" ? `federated:${federatedCount++}` : `single:${spec.connections[0]}`;
  return enqueue({ group, url: "/api/query/batch", panelId: null, payload: spec, extra: {} }, options);
}

export function loadSavedPanel({ dashboardId, panelId, variables }: SavedPanelRun, options: LoadQueryOptions): Promise<QueryResult> {
  const values = variableValues(variables);
  return enqueue(
    {
      group: `panels:${dashboardId}:${JSON.stringify(values)}`,
      url: `/api/dashboards/${dashboardId}/panels/run`,
      panelId,
      payload: {},
      extra: { variables: values },
    },
    options,
  );
}
