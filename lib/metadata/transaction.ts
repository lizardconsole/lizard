import "server-only";
import { sql } from "kysely";
import { logger } from "@/lib/logger";
import { BatchWriter } from "@/lib/batch-writer";
import { createGlobal } from "@/lib/global";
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
  const result = await $metaDB.transaction().execute(async (trx) => {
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
  interval: number;
  maxSize?: number;
}

export function createBatchedTransaction(key: string, options: Omit<BatchedTransactionOptions, "name">): BatchedTransaction {
  return createGlobal(`batched-transaction.${key}`, () => new BatchedTransaction({ name: key, ...options }));
}

export class BatchedTransaction {
  readonly #name: string;
  readonly #writer: BatchWriter<QueuedWrite>;

  constructor({ name, interval, maxSize = 500 }: BatchedTransactionOptions) {
    this.#name = name;
    this.#writer = new BatchWriter({ size: maxSize, interval, write: (items) => this.#write(items) });
  }

  get pending(): number {
    return this.#writer.pending;
  }

  async run<T>(fn: () => Promise<T>, locks: string[] = []): Promise<T> {
    if (inTransaction()) {
      if (locks.length > 0) await lockKeys(...locks);
      return fn();
    }
    return new Promise<T>((resolve, reject) => {
      this.#writer.add({ run: fn, locks, resolve: (value) => resolve(value as T), reject });
    });
  }

  commit(): Promise<void> {
    return this.#writer.flush();
  }

  async #write(items: QueuedWrite[]): Promise<void> {
    const settle: (() => void)[] = [];
    try {
      await transaction(async () => {
        const locks = items.flatMap((item) => item.locks);
        if (locks.length > 0) await lockKeys(...locks);
        for (const item of items) {
          await sql.raw("SAVEPOINT lizard_batch_item").execute(db());
          try {
            const value = await item.run();
            await sql.raw("RELEASE SAVEPOINT lizard_batch_item").execute(db());
            settle.push(() => item.resolve(value));
          } catch (err) {
            await sql.raw("ROLLBACK TO SAVEPOINT lizard_batch_item").execute(db());
            await sql.raw("RELEASE SAVEPOINT lizard_batch_item").execute(db());
            logger.error({ err, component: this.#name }, "batched transaction write failed");
            settle.push(() => item.reject(err));
          }
        }
      });
      for (const done of settle) done();
    } catch (err) {
      logger.error({ err, writes: items.length, component: this.#name }, "failed to write batched transaction");
      for (const item of items) item.reject(err);
    }
  }
}
