"use client";

import { request } from "@/lib/request";
import { config } from "@/config/client";
import { variableValues } from "@/lib/dashboard-variables";
import type { PanelResult, QueryDialect, QueryResult, QueryTarget, VariableOption, VariableView } from "@/lib/types";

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
  variables: VariableView[];
}

export interface VariableOptionsRun {
  dashboardId: string;
  name: string;
  parents: VariableView[];
}

interface BatchResultItem {
  id: string;
  result?: unknown;
  error?: string;
  waiting?: boolean;
}

export class WaitingForVariablesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WaitingForVariablesError";
  }
}

function itemError({ error = "Query failed", waiting }: BatchResultItem): Error {
  return waiting ? new WaitingForVariablesError(error) : new Error(error);
}

interface PendingItem {
  group: string;
  url: string;
  id: string;
  payload?: object;
  body(items: PendingItem[]): object;
  signal: AbortSignal | undefined;
  resolve(r: unknown): void;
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
  const unsettled = Map.groupBy(group, (item) => item.id);
  try {
    for await (const event of request.sse.post<BatchEvent>(first.url, first.body(group), { signal: controller.signal })) {
      if (!("id" in event)) continue;
      const items = unsettled.get(event.id);
      if (!items) continue;
      unsettled.delete(event.id);
      for (const item of items) {
        if (event.error) item.reject(itemError(event));
        else item.resolve(event.result!);
      }
    }
    for (const item of [...unsettled.values()].flat()) item.reject(new Error("Missing result"));
  } catch (e) {
    for (const item of [...unsettled.values()].flat()) item.reject(e);
  }
}

function enqueue<T>(item: Omit<PendingItem, "signal" | "resolve" | "reject">, { signal }: LoadQueryOptions): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const queued: PendingItem = { ...item, signal, resolve: (r) => resolve(r as T), reject };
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

function uniqueIds(items: PendingItem[]): string[] {
  return [...new Set(items.map((item) => item.id))];
}

let queryCount = 0;

export function loadQuery(spec: QuerySpec, options: LoadQueryOptions): Promise<QueryResult> {
  const id = String(queryCount++);
  return enqueue(
    {
      group: spec.target === "federated" ? `federated:${id}` : `single:${spec.connections[0]}`,
      url: "/api/query/batch",
      id,
      payload: spec,
      body: (items) => ({ queries: items.map((item) => ({ id: item.id, ...item.payload })) }),
    },
    options,
  );
}

export function loadSavedPanel({ dashboardId, panelId, variables }: SavedPanelRun, options: LoadQueryOptions): Promise<PanelResult> {
  const values = variableValues(variables);
  return enqueue(
    {
      group: `panels:${dashboardId}:${JSON.stringify(values)}`,
      url: `/api/dashboards/${dashboardId}/panels/run`,
      id: panelId,
      body: (items) => ({ panels: uniqueIds(items), variables: values }),
    },
    options,
  );
}

export function loadVariableOptions(
  { dashboardId, name, parents }: VariableOptionsRun,
  options: LoadQueryOptions,
): Promise<VariableOption[]> {
  const values = variableValues(parents);
  return enqueue(
    {
      group: `options:${dashboardId}:${JSON.stringify(values)}`,
      url: `/api/dashboards/${dashboardId}/variables/options`,
      id: name,
      body: (items) => ({ names: uniqueIds(items), variables: values }),
    },
    options,
  );
}
