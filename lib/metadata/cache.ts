import { logger } from "@/lib/logger";
import { v7 } from "@/lib/uuid";
import { CACHE_CHANNEL, DIALECT, afterCommit, inTransaction, listen, notify } from "./db";

export interface Memo<T, A extends unknown[] = []> {
  (...args: A): T;
  invalidate(...args: [] | A): void;
}

const allMemos: { invalidate(): void }[] = [];

const instanceId = v7();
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
      notify(CACHE_CHANNEL, instanceId).catch((err) =>
        logger.warn({ err, component: "metadata-cache" }, "failed to broadcast cache invalidation"),
      );
    });
  });
}

export function memo<T, A extends unknown[] = []>(load: (...args: A) => T): Memo<T, A> {
  const values = new Map<string, T>();
  const get = ((...args: A) => {
    if (inTransaction()) return load(...args);
    const key = keyOf(args);
    if (values.has(key)) return values.get(key) as T;
    const value = load(...args);
    values.set(key, value);
    if (value instanceof Promise) {
      value.catch(() => {
        if (values.get(key) === value) values.delete(key);
      });
    }
    return value;
  }) as Memo<T, A>;
  const invalidateLocal = (args: unknown[]) => {
    if (args.length === 0) values.clear();
    else values.delete(keyOf(args));
  };
  get.invalidate = (...args: unknown[]) => {
    invalidateLocal(args);
    if (inTransaction()) afterCommit(() => invalidateLocal(args));
    broadcastInvalidation();
  };
  allMemos.push({ invalidate: () => invalidateLocal([]) });
  return get;
}

function invalidateLocalMemos(): void {
  for (const m of allMemos) m.invalidate();
}

export function invalidateAllMemos(): void {
  invalidateLocalMemos();
  if (inTransaction()) afterCommit(invalidateLocalMemos);
  broadcastInvalidation();
}

export async function startCacheSync(): Promise<void> {
  await listen(CACHE_CHANNEL, {
    onMessage(payload) {
      if (payload !== instanceId) invalidateLocalMemos();
    },
    onReconnect: invalidateLocalMemos,
  });
}
