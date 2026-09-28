import type { HistoryRow, HistoryAction } from "@/lib/types";
import { HISTORY_MAX_REVISIONS_PER_ROW } from "@/config";
import { CrudError } from "@/lib/errors";
import { prepared } from "./store";

function assertNotAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new CrudError("Request cancelled", 499);
}

const SYSTEM_ACTOR = "system";

export interface HistoryEntryInput {
  connectionId: string;
  schema: string;
  table: string;
  pk: Record<string, unknown>;
  action: HistoryAction;
  data: Record<string, unknown> | null;
  actor: string | undefined;
}

export interface HistoryScope {
  connectionId: string;
  schema: string;
  table: string;
}

export interface HistoryListQuery extends HistoryScope {
  limit?: number;
}

export interface HistoryRevisionsQuery extends HistoryScope {
  pk: Record<string, unknown>;
}

function rowToHistory(r: Record<string, unknown>): HistoryRow {
  return {
    id: r.id as string,
    connectionId: r.connection_id as string,
    schema: r.schema as string,
    table: r.table as string,
    pk: JSON.parse(r.pk as string),
    revision: r.revision as number,
    action: r.action as HistoryAction,
    data: r.data ? JSON.parse(r.data as string) : null,
    actor: (r.actor as string) || null,
    createdAt: r.created_at as string,
  };
}

export function history(entry: HistoryEntryInput): void {
  history.save(entry);
}

export namespace history {
  export function enabled(): boolean {
    return HISTORY_MAX_REVISIONS_PER_ROW > 0;
  }

  // Fetches the pre-edit snapshot to record, skipping the read entirely when history is disabled.
  export async function before<T>(fetchBefore: () => Promise<T>, signal?: AbortSignal): Promise<T | null> {
    if (!enabled()) return null;
    assertNotAborted(signal);
    return fetchBefore();
  }

  export function save(entry: HistoryEntryInput): void {
    if (!enabled()) return;
    const pkJson = JSON.stringify(entry.pk);
    const nextRevision =
      ((
        prepared(`SELECT MAX(revision) AS m FROM histories WHERE connection_id = ? AND "schema" = ? AND "table" = ? AND pk = ?`).get(
          entry.connectionId,
          entry.schema,
          entry.table,
          pkJson,
        ) as { m: number | null }
      ).m ?? 0) + 1;
    prepared(
      `INSERT INTO histories (connection_id, "schema", "table", pk, revision, action, data, actor) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      entry.connectionId,
      entry.schema,
      entry.table,
      pkJson,
      nextRevision,
      entry.action,
      entry.data ? JSON.stringify(entry.data) : null,
      entry.actor || SYSTEM_ACTOR,
    );
    prepared(`DELETE FROM histories WHERE connection_id = ? AND "schema" = ? AND "table" = ? AND pk = ? AND revision <= ?`).run(
      entry.connectionId,
      entry.schema,
      entry.table,
      pkJson,
      nextRevision - HISTORY_MAX_REVISIONS_PER_ROW,
    );
  }

  export function list(
    { connectionId, schema, table, limit = 500 }: HistoryListQuery,
    signal?: AbortSignal,
  ): HistoryRow[] {
    assertNotAborted(signal);
    const rows = prepared(`SELECT * FROM histories WHERE connection_id = ? AND "schema" = ? AND "table" = ? ORDER BY id DESC LIMIT ?`).all(
      connectionId,
      schema,
      table,
      limit,
    ) as Record<string, unknown>[];
    return rows.map(rowToHistory);
  }

  export function entry(id: string, signal?: AbortSignal): HistoryRow | null {
    assertNotAborted(signal);
    const r = prepared("SELECT * FROM histories WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    return r ? rowToHistory(r) : null;
  }

  export function revisions(
    { connectionId, schema, table, pk }: HistoryRevisionsQuery,
    signal?: AbortSignal,
  ): HistoryRow[] {
    assertNotAborted(signal);
    const rows = prepared(
      `SELECT * FROM histories WHERE connection_id = ? AND "schema" = ? AND "table" = ? AND pk = ? ORDER BY revision DESC`,
    ).all(connectionId, schema, table, JSON.stringify(pk)) as Record<string, unknown>[];
    return rows.map(rowToHistory);
  }
}
