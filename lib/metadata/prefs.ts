import "server-only";
import { PREFS_BATCH_SIZE, PREFS_FLUSH_INTERVAL } from "@/config";
import { createGlobal } from "@/lib/global";
import type { TableScope } from "@/lib/types";
import { lockKeys, placeholders } from "./db";
import { statement } from "./statement";
import { createBatchedTransaction } from "./transaction";

interface PrefsRow {
  prefs: string;
}

interface TablePrefsRow extends PrefsRow {
  connection_id: string;
  schema: string;
  table: string;
}

interface ValueRow {
  value: string;
}

interface PrefRow extends ValueRow {
  key: string;
}

export interface ColumnHiddenPref {
  column: string;
  hidden: boolean;
}

export interface UserTableView {
  connectionId: string;
  schema: string | null;
  table: string;
  view: string;
}

export interface TableViewScope {
  connectionId: string;
  schema: string | null;
}

export const prefsWrites = createGlobal("metadata.prefs.batch", () =>
  createBatchedTransaction({ name: "metadata-prefs", intervalMs: PREFS_FLUSH_INTERVAL, maxSize: PREFS_BATCH_SIZE }),
);

export function flushPrefs(): Promise<void> {
  return prefsWrites.commit();
}

function parsePrefValue(row: ValueRow | undefined): unknown {
  if (!row) return undefined;
  try {
    return JSON.parse(row.value) ?? undefined;
  } catch {
    return undefined;
  }
}

export type PrefValues<T extends unknown[]> = { [K in keyof T]: T[K] | undefined };

export async function getUserPrefs<T extends unknown[] = unknown[]>(
  userId: string,
  keys: { readonly [K in keyof T]: string },
): Promise<PrefValues<T>> {
  const list: readonly string[] = keys;
  if (list.length === 0) return [] as unknown as PrefValues<T>;
  const rows = await statement(`SELECT key, value FROM user_prefs WHERE user_id=? AND key IN (${placeholders(list.length)})`).all<PrefRow>(
    userId,
    ...list,
  );
  const byKey = new Map(rows.map((r) => [r.key, r]));
  return list.map((key) => parsePrefValue(byKey.get(key))) as PrefValues<T>;
}

export interface UserPrefEntry {
  key: string;
  value: unknown;
}

export async function setUserPrefs(userId: string, entries: UserPrefEntry[]): Promise<void> {
  const byKey = new Map(entries.map((e) => [e.key, e.value]));
  if (byKey.size === 0) return;
  const rows = [...byKey].map(() => "(?, ?, ?)").join(", ");
  const params = [...byKey].flatMap(([key, value]) => [userId, key, JSON.stringify(value)]);
  await prefsWrites(async () => {
    await statement(
      `INSERT INTO user_prefs (user_id, key, value)
         VALUES ${rows}
         ON CONFLICT (user_id, key)
         DO UPDATE SET value=excluded.value`,
    ).run(...params);
  });
}

export async function getUserConnPrefs<T extends unknown[] = unknown[]>(
  userId: string,
  connectionId: string,
  keys: { readonly [K in keyof T]: string },
): Promise<PrefValues<T>> {
  const list: readonly string[] = keys;
  if (list.length === 0) return [] as unknown as PrefValues<T>;
  const rows = await statement(
    `SELECT key, value FROM user_conn_prefs WHERE user_id=? AND connection_id=? AND key IN (${placeholders(list.length)})`,
  ).all<PrefRow>(userId, connectionId, ...list);
  const byKey = new Map(rows.map((r) => [r.key, r]));
  return list.map((key) => parsePrefValue(byKey.get(key))) as PrefValues<T>;
}

export async function setUserConnPrefs(userId: string, connectionId: string, entries: UserPrefEntry[]): Promise<void> {
  const byKey = new Map(entries.map((e) => [e.key, e.value]));
  if (byKey.size === 0) return;
  const rows = [...byKey].map(() => "(?, ?, ?, ?)").join(", ");
  const params = [...byKey].flatMap(([key, value]) => [userId, connectionId, key, JSON.stringify(value)]);
  await prefsWrites(async () => {
    await statement(
      `INSERT INTO user_conn_prefs (user_id, connection_id, key, value)
         VALUES ${rows}
         ON CONFLICT (user_id, connection_id, key)
         DO UPDATE SET value=excluded.value`,
    ).run(...params);
  });
}

export async function getUserTablePrefs(userId: string, { connectionId, schema, table }: TableScope): Promise<Record<string, unknown>> {
  const row = await statement(
    `SELECT prefs FROM user_table_prefs
       WHERE user_id=? AND connection_id=? AND schema_name=? AND table_name=?`,
  ).get<PrefsRow>(userId, connectionId, schema ?? "", table);
  if (!row) return {};
  try {
    return JSON.parse(row.prefs);
  } catch {
    return {};
  }
}

export async function setUserTablePrefs(userId: string, scope: TableScope, entries: UserPrefEntry[]): Promise<void> {
  if (entries.length === 0) return;
  const { connectionId, schema, table } = scope;
  const lock = `user_table_prefs:${JSON.stringify([userId, connectionId, schema ?? "", table])}`;
  await prefsWrites(async () => {
    await lockKeys(lock);
    const current = await getUserTablePrefs(userId, scope);
    for (const { key, value } of entries) current[key] = value;
    await statement(
      `INSERT INTO user_table_prefs (user_id, connection_id, schema_name, table_name, prefs)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (user_id, connection_id, schema_name, table_name)
         DO UPDATE SET prefs=excluded.prefs`,
    ).run(userId, connectionId, schema ?? "", table, JSON.stringify(current));
  }, [lock]);
}

const SELECT_TABLE_VIEWS = `SELECT connection_id, schema_name AS "schema", table_name AS "table", prefs FROM user_table_prefs`;

export async function listUserTableViews(userId: string, scope?: TableViewScope): Promise<UserTableView[]> {
  const rows = scope
    ? await statement(`${SELECT_TABLE_VIEWS} WHERE user_id=? AND connection_id=? AND schema_name=?`).all<TablePrefsRow>(
        userId,
        scope.connectionId,
        scope.schema ?? "",
      )
    : await statement(`${SELECT_TABLE_VIEWS} WHERE user_id=?`).all<TablePrefsRow>(userId);
  const views: UserTableView[] = [];
  for (const row of rows) {
    try {
      const view = JSON.parse(row.prefs).viewType;
      if (typeof view === "string" && view !== "table") {
        views.push({ connectionId: row.connection_id, schema: row.schema || null, table: row.table, view });
      }
    } catch {}
  }
  return views;
}

export async function getUserColumnPrefs(userId: string, { connectionId, schema, table }: TableScope): Promise<Record<string, boolean>> {
  const rows = await statement(
    `SELECT column_name, hidden FROM user_column_prefs
       WHERE user_id=? AND connection_id=? AND schema_name=? AND table_name=?`,
  ).all(userId, connectionId, schema ?? "", table);
  const out: Record<string, boolean> = {};
  for (const r of rows) out[r.column_name as string] = !!r.hidden;
  return out;
}

export async function setUserColumnPrefs(
  userId: string,
  { connectionId, schema, table }: TableScope,
  columns: ColumnHiddenPref[],
): Promise<void> {
  const byColumn = new Map(columns.map((c) => [c.column, c.hidden]));
  if (byColumn.size === 0) return;
  const rows = [...byColumn].map(() => "(?, ?, ?, ?, ?, ?)").join(", ");
  const params = [...byColumn].flatMap(([column, hidden]) => [userId, connectionId, schema ?? "", table, column, hidden ? 1 : 0]);
  await prefsWrites(async () => {
    await statement(
      `INSERT INTO user_column_prefs (user_id, connection_id, schema_name, table_name, column_name, hidden)
         VALUES ${rows}
         ON CONFLICT (user_id, connection_id, schema_name, table_name, column_name)
         DO UPDATE SET hidden=excluded.hidden`,
    ).run(...params);
  });
}
