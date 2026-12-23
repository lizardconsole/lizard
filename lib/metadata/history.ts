import type { HistoryRow, HistoryAction } from "@/lib/types";
import { HISTORY_BATCH_SIZE, HISTORY_FLUSH_INTERVAL, HISTORY_MAX_REVISIONS } from "@/config";
import { CrudError } from "@/lib/errors";
import { v7 } from "@/lib/uuid";
import { createGlobal } from "@/lib/global";
import { logger } from "@/lib/logger";
import { lockKeys, type Row } from "./db";
import { statement } from "./statement";
import { createBatchedTransaction } from "./transaction";

interface MaxRow {
  m: number | null;
}

const historyWrites = createGlobal("metadata.history.batch", () =>
  createBatchedTransaction({ name: "metadata-history", intervalMs: HISTORY_FLUSH_INTERVAL, maxSize: HISTORY_BATCH_SIZE }),
);

function assertNotAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new CrudError("Request cancelled", 499);
}

const SYSTEM_ACTOR = "system";

export interface HistoryEntryInput {
  connectionId: string;
  schema: string | null;
  table: string;
  pk: Record<string, unknown>;
  action: HistoryAction;
  data: Record<string, unknown> | null;
  actor: string | undefined;
}

export interface HistoryScope {
  connectionId: string;
  schema: string | null;
  table: string;
}

export interface HistoryListQuery extends HistoryScope {
  limit?: number;
}

export interface HistoryRevisionsQuery extends HistoryScope {
  pk: Record<string, unknown>;
}

function rowToHistory(r: Row): HistoryRow {
  return {
    id: r.id as string,
    connectionId: r.connection_id as string,
    schema: (r.schema as string) || null,
    table: r.table as string,
    pk: JSON.parse(r.pk as string),
    revision: r.revision as number,
    action: r.action as HistoryAction,
    data: r.data ? JSON.parse(r.data as string) : null,
    actor: (r.actor as string) || null,
    createdAt: r.created_at as string,
  };
}

export function history(entry: HistoryEntryInput): Promise<void> {
  return history.save(entry);
}

export namespace history {
  export function flush(): Promise<void> {
    return historyWrites.commit();
  }

  export function enabled(): boolean {
    return HISTORY_MAX_REVISIONS > 0;
  }

  // Fetches the pre-edit snapshot to record, skipping the read entirely when history is disabled.
  export async function before<T>(fetchBefore: () => Promise<T>, signal?: AbortSignal): Promise<T | null> {
    if (!enabled()) return null;
    assertNotAborted(signal);
    return fetchBefore();
  }

  export function save(entry: HistoryEntryInput): Promise<void> {
    if (!enabled()) return Promise.resolve();
    const pkJson = JSON.stringify(entry.pk);
    const schema = entry.schema ?? "";
    const lock = `history:${JSON.stringify([entry.connectionId, schema, entry.table, pkJson])}`;
    void historyWrites(async () => {
      await lockKeys(lock);
      const latest = await statement(
        `SELECT MAX(revision) AS m FROM histories WHERE connection_id = ? AND "schema" = ? AND "table" = ? AND pk = ?`,
      ).get<MaxRow>(entry.connectionId, schema, entry.table, pkJson);
      const nextRevision = (latest?.m ?? 0) + 1;
      await statement(
        `INSERT INTO histories (id, connection_id, "schema", "table", pk, revision, action, data, actor) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        v7(),
        entry.connectionId,
        schema,
        entry.table,
        pkJson,
        nextRevision,
        entry.action,
        entry.data ? JSON.stringify(entry.data) : null,
        entry.actor || SYSTEM_ACTOR,
      );
      await statement(`DELETE FROM histories WHERE connection_id = ? AND "schema" = ? AND "table" = ? AND pk = ? AND revision <= ?`).run(
        entry.connectionId,
        schema,
        entry.table,
        pkJson,
        nextRevision - HISTORY_MAX_REVISIONS,
      );
    }, [lock]).catch((err) => logger.warn({ err }, "failed to save row history"));
    return Promise.resolve();
  }

  export async function list({ connectionId, schema, table, limit = 500 }: HistoryListQuery, signal?: AbortSignal): Promise<HistoryRow[]> {
    assertNotAborted(signal);
    await history.flush();
    const rows = await statement(
      `SELECT * FROM histories WHERE connection_id = ? AND "schema" = ? AND "table" = ? ORDER BY id DESC LIMIT ?`,
    ).all(connectionId, schema ?? "", table, limit);
    return rows.map(rowToHistory);
  }

  export async function entry(id: string, signal?: AbortSignal): Promise<HistoryRow | null> {
    assertNotAborted(signal);
    await history.flush();
    const r = await statement("SELECT * FROM histories WHERE id = ?").get(id);
    return r ? rowToHistory(r) : null;
  }

  export async function revisions({ connectionId, schema, table, pk }: HistoryRevisionsQuery, signal?: AbortSignal): Promise<HistoryRow[]> {
    assertNotAborted(signal);
    await history.flush();
    const rows = await statement(
      `SELECT * FROM histories WHERE connection_id = ? AND "schema" = ? AND "table" = ? AND pk = ? ORDER BY revision DESC`,
    ).all(connectionId, schema ?? "", table, JSON.stringify(pk));
    return rows.map(rowToHistory);
  }
}
