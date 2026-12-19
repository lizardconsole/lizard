import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import type { Transaction } from "kysely";
import { createGlobal } from "@/lib/global";
import type { Database as MetadataSchema } from "./schema";

export type AfterCommitCallback = () => void;

export interface TxContext {
  trx: Transaction<MetadataSchema>;
  open: boolean;
  afterCommit: AfterCommitCallback[];
}

export const txStorage = createGlobal("metadata.tx", () => new AsyncLocalStorage<TxContext>());
