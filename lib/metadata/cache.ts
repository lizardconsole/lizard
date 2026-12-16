import { createGlobal } from "@/lib/global";
import { logger } from "@/lib/logger";
import { v7 } from "@/lib/uuid";
import { LRUCache } from "lru-cache";
import { METADATA_CACHE_MAX_ENTRIES, METADATA_CACHE_TTL_SECONDS } from "@/config/database";
import { CACHE_CHANNEL, DIALECT, afterCommit, listen, notify } from "./db";
import { inTransaction } from "./transaction";

export interface Memo<T, A extends unknown[] = []> {
  (...args: A): T;
  invalidate(...args: [] | A): void;
}

interface RegisteredMemo {
  owner: symbol;
  clear(): void;
}

interface SharedCache {
  memos: RegisteredMemo[];
  instanceId: string;
  syncStarted: boolean;
}

const shared = createGlobal<SharedCache>("metadata.cache", () => ({
  memos: [],
  instanceId: v7(),
  syncStarted: false,
}));
const owner = Symbol("metadata-cache-module");
let broadcastQueued = false;

function keyOf(args: unknown[]): string {
  if (args.length === 0) return "";
  if (args.length === 1 && typeof args[0] === "string") return args[0];
  return JSON.stringify(args);
}

function broadcastInvalidation(): void {
  if (DIALECT !== "postgres") return;
  afterCommit(() => {
    if (broadcastQueued) return;
    broadcastQueued = true;
    queueMicrotask(() => {
      broadcastQueued = false;
      notify(CACHE_CHANNEL, shared.instanceId).catch((err) =>
        logger.warn({ err, component: "metadata-cache" }, "failed to broadcast cache invalidation"),
      );
    });
  });
}

interface MemoEntry<T> {
  value: T;
}

export function memo<T, A extends unknown[] = []>(load: (...args: A) => T): Memo<T, A> {
  const values = new LRUCache<string, MemoEntry<T>>({ max: METADATA_CACHE_MAX_ENTRIES, ttl: METADATA_CACHE_TTL_SECONDS * 1000 });
  const get = ((...args: A) => {
    if (inTransaction()) return load(...args);
    const key = keyOf(args);
    const hit = values.get(key);
    if (hit) return hit.value;
    const entry: MemoEntry<T> = { value: load(...args) };
    values.set(key, entry);
    if (entry.value instanceof Promise) {
      entry.value.catch(() => {
        if (values.get(key) === entry) values.delete(key);
      });
    }
    return entry.value;
  }) as Memo<T, A>;
  const invalidateLocal = (args: unknown[]) => {
    if (args.length === 0) values.clear();
    else values.delete(keyOf(args));
  };
  get.invalidate = (...args: unknown[]) => {
    invalidateLocal(args);
    clearOtherModules();
    if (inTransaction()) {
      afterCommit(() => {
        invalidateLocal(args);
        clearOtherModules();
      });
    }
    broadcastInvalidation();
  };
  shared.memos.push({ owner, clear: () => values.clear() });
  return get;
}

function clearOtherModules(): void {
  for (const m of shared.memos) if (m.owner !== owner) m.clear();
}

function clearEveryMemo(): void {
  for (const m of shared.memos) m.clear();
}

export function invalidateAllMemos(): void {
  clearEveryMemo();
  if (inTransaction()) afterCommit(clearEveryMemo);
  broadcastInvalidation();
}

export async function startCacheSync(): Promise<void> {
  if (shared.syncStarted) return;
  shared.syncStarted = true;
  await listen(CACHE_CHANNEL, {
    onMessage(payload) {
      if (payload !== shared.instanceId) clearEveryMemo();
    },
    onReconnect: clearEveryMemo,
  });
}
