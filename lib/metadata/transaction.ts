import "server-only";
import { sql } from "kysely";
import { logger } from "@/lib/logger";
import { onShutdown } from "@/lib/shutdown";
import { db, lockKeys, $metaDB } from "./db";
import { txStorage, type AfterCommitCallback, type TxContext } from "./tx-context";

const log = logger.child({ component: "metadata-tx" });

export function inTransaction(): boolean {
  return !!txStorage.getStore()?.open;
}

function runAfterCommit(callbacks: AfterCommitCallback[]): void {
  for (const callback of callbacks) {
    try {
      callback();
    } catch (err) {
      log.error({ err }, "metadata afterCommit callback failed");
    }
  }
}

export async function transaction<T>(fn: () => Promise<T>): Promise<T> {
  if (inTransaction()) return fn();
  const commitCallbacks: AfterCommitCallback[] = [];
  const result = await $metaDB
    .transaction()
    .execute(async (trx) => {
      const ctx: TxContext = { trx, open: true, afterCommit: commitCallbacks };
      try {
        return await txStorage.run(ctx, fn);
      } finally {
        ctx.open = false;
      }
    });
  runAfterCommit(commitCallbacks);
  return result;
}

export namespace transaction {
  export function escape<T>(fn: () => Promise<T>): Promise<T> {
    return txStorage.exit(fn);
  }
}

interface QueuedWrite {
  run: () => Promise<unknown>;
  locks: string[];
  resolve: (value: unknown) => void;
  reject: (err: unknown) => void;
}

export interface BatchedTransactionOptions {
  name: string;
  intervalMs: number;
  maxSize?: number;
}

export interface BatchedTransaction {
  <T>(run: () => Promise<T>, locks?: string[]): Promise<T>;
  commit(): Promise<void>;
  readonly pending: number;
}

export function createBatchedTransaction({ name, intervalMs, maxSize = 500 }: BatchedTransactionOptions): BatchedTransaction {
  const queue: QueuedWrite[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let tail: Promise<void> = Promise.resolve();
  let hooksRegistered = false;

  async function runBatch(items: QueuedWrite[]): Promise<void> {
    const outcomes: { item: QueuedWrite; value?: unknown; error?: unknown; failed: boolean }[] = [];
    try {
      await transaction(async () => {
        const locks = items.flatMap((item) => item.locks);
        if (locks.length > 0) await lockKeys(...locks);
        for (const item of items) {
          await sql.raw("SAVEPOINT lizard_batch_item").execute(db());
          try {
            const value = await item.run();
            await sql.raw("RELEASE SAVEPOINT lizard_batch_item").execute(db());
            outcomes.push({ item, value, failed: false });
          } catch (error) {
            await sql.raw("ROLLBACK TO SAVEPOINT lizard_batch_item").execute(db());
            await sql.raw("RELEASE SAVEPOINT lizard_batch_item").execute(db());
            outcomes.push({ item, error, failed: true });
          }
        }
      });
      for (const outcome of outcomes) {
        if (outcome.failed) {
          logger.error({ err: outcome.error, component: name }, "batched transaction write failed");
          outcome.item.reject(outcome.error);
        } else {
          outcome.item.resolve(outcome.value);
        }
      }
    } catch (err) {
      logger.error({ err, writes: items.length, component: name }, "failed to write batched transaction");
      for (const item of items) item.reject(err);
    }
  }

  function commit(): Promise<void> {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (queue.length > 0) {
      const items = queue.splice(0, queue.length);
      tail = tail.then(() => runBatch(items));
    }
    return tail;
  }

  function registerShutdown(): void {
    if (hooksRegistered) return;
    hooksRegistered = true;
    onShutdown(commit);
  }

  async function enqueue<T>(run: () => Promise<T>, locks: string[] = []): Promise<T> {
    if (inTransaction()) {
      if (locks.length > 0) await lockKeys(...locks);
      return run();
    }
    return new Promise<T>((resolve, reject) => {
      queue.push({ run, locks, resolve: (value) => resolve(value as T), reject });
      registerShutdown();
      if (queue.length >= maxSize) {
        void commit();
      } else if (!timer) {
        timer = setTimeout(() => {
          timer = null;
          void commit();
        }, intervalMs);
        timer.unref?.();
      }
    });
  }

  const batched = Object.assign(enqueue, { commit }) as BatchedTransaction;
  Object.defineProperty(batched, "pending", { get: () => queue.length });
  return batched;
}
