import { v7 } from "@/lib/uuid";
import { createGlobal } from "@/lib/global";
import { z } from "zod";
import type { ConnectionPatch } from "@/lib/connections-shared";
import type {
  ConnectionConfig,
  ConnectionInput,
  DbEngine,
  VirtualFk,
  TableOverride,
  ColumnOverride,
  ColumnOverridePatchInput,
  ColumnOverrideExtra,
  ColumnOptionEntry,
  RecordComment,
  SavedView,
} from "@/lib/types";
import { runMigrations } from "@/migrations";
import { encrypt, decrypt } from "@/lib/crypto";
import { memo, invalidateAllMemos, startCacheSync } from "./cache";
import { prefsWrites, flushPrefs } from "./prefs-writes";
import { transaction, afterCommit, lockKeys, placeholders, type Param, type Row, statement } from "@/lib/metadata";
import { bus } from "@/lib/bus";
import { logger } from "@/lib/logger";
import { PRIVATE_DASHBOARD } from "@/lib/auth/store";
import {
  CONNECTION_TAGS,
  listTagsInUse,
  pruneOrphanTags,
  resolveTagIds,
  setTags,
  tagFilterClause,
  tagNameById,
  tagNamesForIds,
  tagsColumn,
} from "./tags";

export { statement } from "./statement";
export { transaction } from "./transaction";
export { flushPrefs };

interface CountRow {
  n: number;
}

interface LabelRow {
  label: string | null;
}

interface PrefsRow {
  prefs: string;
}

interface TablePrefsRow extends PrefsRow {
  connection_id: string;
  schema_name: string;
  table_name: string;
}

interface ValueRow {
  value: string;
}

interface PrefRow extends ValueRow {
  key: string;
}

interface ConfigRow {
  config: string;
}

interface OwnerRow {
  owner_id?: string;
}

interface ConnectionIdRow {
  connection_id: string;
}

export interface OwnedResourceCounts {
  sharedDashboards: number;
  privateDashboards: number;
  privateViews: number;
  privateFilters: number;
}

interface ColumnHiddenPref {
  column: string;
  hidden: boolean;
}

async function count(sql: string, ...params: Param[]): Promise<number> {
  return (await statement(sql).get<CountRow>(...params))?.n ?? 0;
}

export async function initMetadataDb(): Promise<void> {
  await runMigrations();
  resetMetadataCaches();
  await startCacheSync();
}

export function resetMetadataCaches(): void {
  invalidateAllMemos();
}

function safeDecrypt<T extends string | null | undefined>(value: T, fallback: T): T | string {
  try {
    return decrypt(value);
  } catch {
    return fallback;
  }
}

function rowToConnection(r: Row): ConnectionConfig {
  return {
    id: r.id as string,
    name: r.name as string,
    label: (r.label as string | null) || (r.name as string),
    engine: r.engine as DbEngine,
    host: r.host as string,
    port: r.port as number,
    database: r.database as string,
    readUser: r.read_user as string,
    readPassword: safeDecrypt(r.read_password as string, ""),
    writeUser: (r.write_user as string | null) ?? null,
    writePassword: safeDecrypt(r.write_password as string | null, null),
    ssl: !!r.ssl,
    allowedSchemas: r.allowed_schemas ? JSON.parse(r.allowed_schemas as string) : null,
    options: (r.options as string) || null,
    disabled: !!r.disabled,
    readOnly: !!r.read_only,
    tags: r.tags ? JSON.parse(r.tags as string) : [],
    description: (r.description as string | null) ?? null,
    createdAt: r.created_at as string,
  };
}

const CONNECTION_CHANGE_CHANNEL = "connection-change";

export function onConnectionChange(listener: (connectionId: string) => void): void {
  bus.addEventListener(CONNECTION_CHANGE_CHANNEL, (e) => {
    const connectionId = (e as CustomEvent<string>).detail;
    try {
      listener(connectionId);
    } catch (err) {
      logger.warn({ err, connectionId }, "connection change listener failed");
    }
  });
}

function emitConnectionChange(connectionId: string): void {
  afterCommit(() => bus.dispatchEvent(new CustomEvent(CONNECTION_CHANGE_CHANNEL, { detail: connectionId })));
}

function connectionChanged(connectionId: string): void {
  invalidateConnections();
  emitConnectionChange(connectionId);
}

const CONNECTION_COLUMNS = `c.*, ${tagsColumn(CONNECTION_TAGS, "c")}`;

const allConnections = memo<Promise<ConnectionConfig[]>>(async () => {
  const rows = await statement(`SELECT ${CONNECTION_COLUMNS} FROM connections c ORDER BY c.created_at`).all();
  return rows.map(rowToConnection);
});

export const getConnection = memo<Promise<ConnectionConfig | null>, [string]>(async (idOrName) => {
  const row = await statement(
    `SELECT ${CONNECTION_COLUMNS} FROM connections c WHERE c.id = ? OR c.name = ? ORDER BY CASE WHEN c.id = ? THEN 0 ELSE 1 END LIMIT 1`,
  ).get<Row>(idOrName, idOrName, idOrName);
  return row ? rowToConnection(row) : null;
});

export const getConnections = memo<Promise<(ConnectionConfig | null)[]>, [string[]]>(async (keys) => {
  if (keys.length === 0) return [];
  const list = placeholders(keys.length);
  const rows = await statement(`SELECT ${CONNECTION_COLUMNS} FROM connections c WHERE c.id IN (${list}) OR c.name IN (${list})`).all(
    ...keys,
    ...keys,
  );
  const conns = rows.map(rowToConnection);
  return keys.map((key) => conns.find((c) => c.id === key) ?? conns.find((c) => c.name === key) ?? null);
});

function invalidateConnections(): void {
  allConnections.invalidate();
  getConnection.invalidate();
  getConnections.invalidate();
}

export async function listConnections(names?: string[]): Promise<ConnectionConfig[]> {
  const all = await allConnections();
  if (names && names.length > 0) {
    const wanted = new Set(names);
    return all.filter((c) => wanted.has(c.name) || wanted.has(c.id));
  }
  return all;
}

export function listConnectionTags(): Promise<string[]> {
  return listTagsInUse(CONNECTION_TAGS);
}

export async function listConnectionsByTags(tags: string[]): Promise<ConnectionConfig[]> {
  if (tags.length === 0) return allConnections();
  const where = tags.map(() => tagFilterClause(CONNECTION_TAGS, "c")).join(" AND ");
  const rows = await statement(`SELECT ${CONNECTION_COLUMNS} FROM connections c WHERE ${where} ORDER BY c.created_at`).all(...tags);
  return rows.map(rowToConnection);
}

export async function addConnection(input: ConnectionInput): Promise<ConnectionConfig> {
  const id = v7();
  await transaction(async () => {
    await statement(
      `INSERT INTO connections (id, name, label, engine, host, port, database, read_user, read_password, write_user, write_password, ssl, allowed_schemas, options, disabled, read_only, description)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      input.name,
      input.label || null,
      input.engine,
      input.host,
      input.port,
      input.database,
      input.readUser,
      encrypt(input.readPassword) ?? null,
      input.writeUser,
      encrypt(input.writePassword) ?? null,
      input.ssl ? 1 : 0,
      input.allowedSchemas ? JSON.stringify(input.allowedSchemas) : null,
      input.options || null,
      input.disabled ? 1 : 0,
      input.readOnly ? 1 : 0,
      input.description || null,
    );
    await setTags(CONNECTION_TAGS, id, input.tags ?? []);
  });
  invalidateConnections();
  return (await getConnection(id))!;
}

async function rawConnectionLabel(id: string): Promise<string | null> {
  const r = await statement("SELECT label FROM connections WHERE id = ?").get<LabelRow>(id);
  return r?.label ?? null;
}

export async function updateConnection(id: string, input: ConnectionPatch): Promise<ConnectionConfig | null> {
  const existing = await getConnection(id);
  if (!existing) return null;
  const provided = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
  const merged = { ...existing, ...provided };
  const rawLabel: string | null = input.label !== undefined ? input.label || null : await rawConnectionLabel(id);
  await transaction(async () => {
    await statement(
      `UPDATE connections SET name=?, label=?, engine=?, host=?, port=?, database=?, read_user=?, read_password=?, write_user=?, write_password=?, ssl=?, allowed_schemas=?, options=?, disabled=?, read_only=?, description=? WHERE id=?`,
    ).run(
      merged.name,
      rawLabel,
      merged.engine,
      merged.host,
      merged.port,
      merged.database,
      merged.readUser,
      encrypt(merged.readPassword) ?? null,
      merged.writeUser,
      encrypt(merged.writePassword) ?? null,
      merged.ssl ? 1 : 0,
      merged.allowedSchemas ? JSON.stringify(merged.allowedSchemas) : null,
      merged.options || null,
      merged.disabled ? 1 : 0,
      merged.readOnly ? 1 : 0,
      merged.description || null,
      id,
    );
    if (provided.tags !== undefined) await setTags(CONNECTION_TAGS, id, merged.tags);
  });
  connectionChanged(id);
  return getConnection(id);
}

export async function deleteConnection(id: string): Promise<void> {
  await flushPrefs();
  await transaction(async () => {
    await statement("DELETE FROM team_connections WHERE connection_id = ?").run(id);
    await statement("DELETE FROM connections WHERE id = ?").run(id);
  });
  connectionChanged(id);
}

function mapVirtualFkRow(r: Row): VirtualFk {
  return {
    id: r.id as string,
    fromConnection: r.from_connection as string,
    fromSchema: r.from_schema as string,
    fromTable: r.from_table as string,
    toConnection: r.to_connection as string,
    toSchema: r.to_schema as string,
    toTable: r.to_table as string,
    pairs: JSON.parse((r.pairs as string) || "[]"),
    constants: JSON.parse((r.constants as string) || "[]"),
    label: (r.label as string) || null,
    joinHint: (r.join_hint as string) || null,
  };
}

export async function listVirtualFks(): Promise<VirtualFk[]> {
  const rows = await statement("SELECT * FROM virtual_fks").all();
  return rows.map(mapVirtualFkRow);
}

export async function getVirtualFk(id: string): Promise<VirtualFk | null> {
  const row = await statement("SELECT * FROM virtual_fks WHERE id = ?").get(id);
  return row ? mapVirtualFkRow(row) : null;
}

export async function listVirtualFksForConnection(connectionId: string): Promise<VirtualFk[]> {
  const rows = await statement("SELECT * FROM virtual_fks WHERE from_connection = ? OR to_connection = ?").all(connectionId, connectionId);
  return rows.map(mapVirtualFkRow);
}

export async function addVirtualFk(fk: Omit<VirtualFk, "id">): Promise<VirtualFk> {
  const id = v7();
  await statement(
    `INSERT INTO virtual_fks (id, from_connection, from_schema, from_table, to_connection, to_schema, to_table, pairs, constants, label, join_hint)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    fk.fromConnection,
    fk.fromSchema,
    fk.fromTable,
    fk.toConnection,
    fk.toSchema,
    fk.toTable,
    JSON.stringify(fk.pairs),
    JSON.stringify(fk.constants),
    fk.label,
    fk.joinHint,
  );
  return { ...fk, id };
}

export async function updateVirtualFk(id: string, fk: Omit<VirtualFk, "id">): Promise<VirtualFk> {
  const res = await statement(
    `UPDATE virtual_fks
        SET from_connection = ?, from_schema = ?, from_table = ?,
            to_connection = ?, to_schema = ?, to_table = ?,
            pairs = ?, constants = ?, label = ?, join_hint = ?
      WHERE id = ?`,
  ).run(
    fk.fromConnection,
    fk.fromSchema,
    fk.fromTable,
    fk.toConnection,
    fk.toSchema,
    fk.toTable,
    JSON.stringify(fk.pairs),
    JSON.stringify(fk.constants),
    fk.label,
    fk.joinHint,
    id,
  );
  if (res.changes === 0) throw new Error("That relationship no longer exists");
  return { ...fk, id };
}

export async function deleteVirtualFk(id: string): Promise<void> {
  await statement("DELETE FROM virtual_fks WHERE id = ?").run(id);
}

function parseJsonColumn<T>(raw: unknown): T | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function mapTableOverrideRow(r: Row, tagNames: Map<number, string>): TableOverride {
  return {
    connectionId: r.connection_id as string,
    schema: r.schema_name as string,
    table: r.table_name as string,
    hidden: !!r.hidden,
    displayColumn: (r.display_column as string) || null,
    label: (r.label as string) || null,
    note: (r.note as string) || null,
    primaryKey: parseJsonColumn<string[]>(r.primary_key),
    searchable: !!r.searchable,
    defaultSort: (r.default_sort as string) || null,
    defaultSortDir: (r.default_sort_dir as "asc" | "desc") || null,
    tags: tagNamesForIds(parseJsonColumn<number[]>(r.tag_ids), tagNames),
  };
}

export async function getTableOverride(connectionId: string, schema: string, table: string): Promise<TableOverride | null> {
  const r = await statement("SELECT * FROM table_overrides WHERE connection_id=? AND schema_name=? AND table_name=?").get(
    connectionId,
    schema,
    table,
  );
  if (!r) return null;
  return mapTableOverrideRow(r, await tagNameById());
}

export async function listTableOverrides(): Promise<TableOverride[]> {
  const rows = await statement("SELECT * FROM table_overrides").all();
  const tagNames = await tagNameById();
  return rows.map((r) => mapTableOverrideRow(r, tagNames));
}

export const listTableOverridesForConnection = memo(async (connectionId: string): Promise<TableOverride[]> => {
  const rows = await statement("SELECT * FROM table_overrides WHERE connection_id = ?").all(connectionId);
  const tagNames = await tagNameById();
  return rows.map((r) => mapTableOverrideRow(r, tagNames));
});

export async function setTableOverride(o: TableOverride): Promise<void> {
  const tagIds = await resolveTagIds(o.tags ?? []);
  await statement(
    `INSERT INTO table_overrides (connection_id, schema_name, table_name, hidden, display_column, label, note, primary_key, searchable, default_sort, default_sort_dir, tag_ids)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (connection_id, schema_name, table_name)
       DO UPDATE SET hidden=excluded.hidden, display_column=excluded.display_column, label=excluded.label,
                     note=excluded.note,
                     primary_key=excluded.primary_key, searchable=excluded.searchable,
                     default_sort=excluded.default_sort, default_sort_dir=excluded.default_sort_dir,
                     tag_ids=excluded.tag_ids`,
  ).run(
    o.connectionId,
    o.schema,
    o.table,
    o.hidden ? 1 : 0,
    o.displayColumn ?? null,
    o.label ?? null,
    o.note ?? null,
    o.primaryKey ? JSON.stringify(o.primaryKey) : null,
    o.searchable ? 1 : 0,
    o.defaultSort ?? null,
    o.defaultSortDir ?? null,
    tagIds.length ? JSON.stringify(tagIds) : null,
  );
  listTableOverridesForConnection.invalidate(o.connectionId);
}

const DEFAULT_COLUMN_OVERRIDE_EXTRA: ColumnOverrideExtra = { virtual: false };

function mapColumnOverrideRow(r: Row): ColumnOverride {
  return {
    id: r.id as string,
    connectionId: r.connection_id as string,
    schema: r.schema_name as string,
    table: r.table_name as string,
    column: r.column_name as string,
    label: (r.label as string) || null,
    widget: (r.widget as string) || null,
    hidden: !!r.hidden,
    hiddenInGrid: !!r.hidden_in_grid,
    showOnCard: !!r.show_on_card,
    readonly: !!r.readonly,
    redacted: !!r.redacted,
    sortOrder: r.sort_order as number | null,
    help: (r.help as string) || null,
    options: parseJsonColumn<ColumnOptionEntry[]>(r.options),
    extra: { ...DEFAULT_COLUMN_OVERRIDE_EXTRA, ...parseJsonColumn<Partial<ColumnOverrideExtra>>(r.extra) },
  };
}

type ColumnOverrideChangeListener = (connectionId: string) => void;

const columnOverrideListeners = createGlobal("metadata.column-override.listeners", () => new Set<ColumnOverrideChangeListener>());

export function onColumnOverrideChange(listener: ColumnOverrideChangeListener): void {
  columnOverrideListeners.add(listener);
}

function noticeColumnOverrideChange(connectionId: string): void {
  listColumnOverridesForConnection.invalidate(connectionId);
  for (const listener of columnOverrideListeners) {
    try {
      listener(connectionId);
    } catch (err) {
      logger.warn({ err, connectionId }, "column override change listener failed");
    }
  }
}

export async function listColumnOverrides(): Promise<ColumnOverride[]> {
  const rows = await statement("SELECT * FROM column_overrides").all();
  return rows.map(mapColumnOverrideRow);
}

export const listColumnOverridesForConnection = memo(async (connectionId: string): Promise<ColumnOverride[]> => {
  const rows = await statement("SELECT * FROM column_overrides WHERE connection_id = ?").all(connectionId);
  return rows.map(mapColumnOverrideRow);
});

export async function getColumnOverrides(connectionId: string, schema: string, table: string): Promise<ColumnOverride[]> {
  return (await listColumnOverridesForConnection(connectionId)).filter((o) => o.schema === schema && o.table === table);
}

export async function getColumnOverrideById(id: string): Promise<ColumnOverride | undefined> {
  const row = await statement("SELECT * FROM column_overrides WHERE id = ?").get(id);
  return row ? mapColumnOverrideRow(row) : undefined;
}

export async function patchColumnOverride(input: ColumnOverridePatchInput): Promise<void> {
  const { connectionId, schema, table, column, patch } = input;
  await transaction(async () => {
    await lockKeys(`column_override:${connectionId}:${schema}:${table}:${column}`);
    const row = await statement(
      "SELECT * FROM column_overrides WHERE connection_id = ? AND schema_name = ? AND table_name = ? AND column_name = ?",
    ).get(connectionId, schema, table, column);
    const base: ColumnOverride = row
      ? mapColumnOverrideRow(row)
      : {
          id: v7(),
          connectionId,
          schema,
          table,
          column,
          label: null,
          widget: null,
          hidden: false,
          hiddenInGrid: false,
          showOnCard: false,
          readonly: false,
          redacted: false,
          sortOrder: null,
          help: null,
          options: null,
          extra: { virtual: false },
        };
    const changes = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
    await setColumnOverride({ ...base, ...changes });
  });
}

export async function setColumnOverride(o: ColumnOverride): Promise<void> {
  await statement(
    `INSERT INTO column_overrides (id, connection_id, schema_name, table_name, column_name, label, widget, hidden, hidden_in_grid, show_on_card, readonly, redacted, sort_order, help, options, extra)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id)
       DO UPDATE SET connection_id=excluded.connection_id, schema_name=excluded.schema_name, table_name=excluded.table_name,
                     column_name=excluded.column_name, label=excluded.label, widget=excluded.widget, hidden=excluded.hidden,
                     hidden_in_grid=excluded.hidden_in_grid, show_on_card=excluded.show_on_card,
                     readonly=excluded.readonly, redacted=excluded.redacted, sort_order=excluded.sort_order, help=excluded.help,
                     options=excluded.options, extra=excluded.extra`,
  ).run(
    o.id,
    o.connectionId,
    o.schema,
    o.table,
    o.column,
    o.label ?? null,
    o.widget ?? null,
    o.hidden ? 1 : 0,
    o.hiddenInGrid ? 1 : 0,
    o.showOnCard ? 1 : 0,
    o.readonly ? 1 : 0,
    o.redacted ? 1 : 0,
    o.sortOrder ?? null,
    o.help ?? null,
    o.options ? JSON.stringify(o.options) : null,
    o.extra ? JSON.stringify(o.extra) : null,
  );
  noticeColumnOverrideChange(o.connectionId);
}

export async function deleteColumnOverride(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const rows = await statement(
    `SELECT DISTINCT connection_id FROM column_overrides WHERE id IN (${placeholders(ids.length)})`,
  ).all<ConnectionIdRow>(...ids);
  await statement(`DELETE FROM column_overrides WHERE id IN (${placeholders(ids.length)})`).run(...ids);
  for (const r of rows) noticeColumnOverrideChange(r.connection_id);
}

export async function getUserColumnPrefs(
  userId: string,
  connectionId: string,
  schema: string,
  table: string,
): Promise<Record<string, boolean>> {
  const rows = await statement(
    `SELECT column_name, hidden FROM user_column_prefs
       WHERE user_id=? AND connection_id=? AND schema_name=? AND table_name=?`,
  ).all(userId, connectionId, schema, table);
  const out: Record<string, boolean> = {};
  for (const r of rows) out[r.column_name as string] = !!r.hidden;
  return out;
}

const UPSERT_USER_COLUMN_PREF = `INSERT INTO user_column_prefs (user_id, connection_id, schema_name, table_name, column_name, hidden)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, connection_id, schema_name, table_name, column_name)
       DO UPDATE SET hidden=excluded.hidden`;

export async function setUserColumnPref(
  userId: string,
  connectionId: string,
  schema: string,
  table: string,
  column: string,
  hidden: boolean,
): Promise<void> {
  await prefsWrites(async () => {
    await statement(UPSERT_USER_COLUMN_PREF).run(userId, connectionId, schema, table, column, hidden ? 1 : 0);
  });
}

export async function setUserColumnPrefs(
  userId: string,
  connectionId: string,
  schema: string,
  table: string,
  columns: ColumnHiddenPref[],
): Promise<void> {
  await prefsWrites(async () => {
    for (const c of columns) {
      await statement(UPSERT_USER_COLUMN_PREF).run(userId, connectionId, schema, table, c.column, c.hidden ? 1 : 0);
    }
  });
}

export async function getUserTablePrefs(
  userId: string,
  connectionId: string,
  schema: string,
  table: string,
): Promise<Record<string, unknown>> {
  const row = await statement(
    `SELECT prefs FROM user_table_prefs
       WHERE user_id=? AND connection_id=? AND schema_name=? AND table_name=?`,
  ).get<PrefsRow>(userId, connectionId, schema, table);
  if (!row) return {};
  try {
    return JSON.parse(row.prefs);
  } catch {
    return {};
  }
}

export interface UserTableView {
  connectionId: string;
  schema: string;
  table: string;
  view: string;
}

export interface TableViewScope {
  connectionId: string;
  schema: string;
}

export async function listUserTableViews(userId: string, scope?: TableViewScope): Promise<UserTableView[]> {
  const rows = scope
    ? await statement(
        `SELECT connection_id, schema_name, table_name, prefs FROM user_table_prefs
           WHERE user_id=? AND connection_id=? AND schema_name=?`,
      ).all<TablePrefsRow>(userId, scope.connectionId, scope.schema)
    : await statement(`SELECT connection_id, schema_name, table_name, prefs FROM user_table_prefs WHERE user_id=?`).all<TablePrefsRow>(
        userId,
      );
  const views: UserTableView[] = [];
  for (const row of rows) {
    try {
      const view = JSON.parse(row.prefs).viewType;
      if (typeof view === "string" && view !== "table") {
        views.push({ connectionId: row.connection_id, schema: row.schema_name, table: row.table_name, view });
      }
    } catch {}
  }
  return views;
}

export async function setUserTablePref(
  userId: string,
  connectionId: string,
  schema: string,
  table: string,
  key: string,
  value: unknown,
): Promise<void> {
  const lock = `user_table_prefs:${JSON.stringify([userId, connectionId, schema, table])}`;
  await prefsWrites(async () => {
    await lockKeys(lock);
    const current = await getUserTablePrefs(userId, connectionId, schema, table);
    current[key] = value;
    await statement(
      `INSERT INTO user_table_prefs (user_id, connection_id, schema_name, table_name, prefs)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (user_id, connection_id, schema_name, table_name)
         DO UPDATE SET prefs=excluded.prefs`,
    ).run(userId, connectionId, schema, table, JSON.stringify(current));
  }, [lock]);
}

function parsePrefValue(row: ValueRow | undefined): unknown {
  if (!row) return null;
  try {
    return JSON.parse(row.value);
  } catch {
    return null;
  }
}

export async function getUserPref(userId: string, key: string): Promise<unknown> {
  return parsePrefValue(await statement("SELECT value FROM user_prefs WHERE user_id=? AND key=?").get<ValueRow>(userId, key));
}

export async function getUserPrefs(userId: string, keys: readonly string[]): Promise<unknown[]> {
  if (keys.length === 0) return [];
  const rows = await statement(`SELECT key, value FROM user_prefs WHERE user_id=? AND key IN (${placeholders(keys.length)})`).all<PrefRow>(
    userId,
    ...keys,
  );
  const byKey = new Map(rows.map((r) => [r.key, r]));
  return keys.map((key) => parsePrefValue(byKey.get(key)));
}

export async function setUserPref(userId: string, key: string, value: unknown): Promise<void> {
  await prefsWrites(async () => {
    await statement(
      `INSERT INTO user_prefs (user_id, key, value)
         VALUES (?, ?, ?)
         ON CONFLICT (user_id, key)
         DO UPDATE SET value=excluded.value`,
    ).run(userId, key, JSON.stringify(value));
  });
}

export async function getUserConnPref(userId: string, connectionId: string, key: string): Promise<unknown> {
  return parsePrefValue(
    await statement("SELECT value FROM user_conn_prefs WHERE user_id=? AND connection_id=? AND key=?").get<ValueRow>(
      userId,
      connectionId,
      key,
    ),
  );
}

export async function setUserConnPref(userId: string, connectionId: string, key: string, value: unknown): Promise<void> {
  await prefsWrites(async () => {
    await statement(
      `INSERT INTO user_conn_prefs (user_id, connection_id, key, value)
         VALUES (?, ?, ?, ?)
         ON CONFLICT (user_id, connection_id, key)
         DO UPDATE SET value=excluded.value`,
    ).run(userId, connectionId, key, JSON.stringify(value));
  });
}

function rowToComment(r: Row): RecordComment {
  return {
    id: r.id as string,
    authorId: r.author_id as string,
    authorName: (r.author_name as string) || null,
    connectionId: r.connection_id as string,
    schema: r.schema_name as string,
    table: r.table_name as string,
    pkKey: r.pk_key as string,
    body: r.body as string,
    createdAt: r.created_at as string,
  };
}

export async function listRecordComments(connectionId: string, schema: string, table: string, pkKey: string): Promise<RecordComment[]> {
  const rows = await statement(
    `SELECT * FROM record_comments
       WHERE connection_id=? AND schema_name=? AND table_name=? AND pk_key=?
       ORDER BY created_at`,
  ).all(connectionId, schema, table, pkKey);
  return rows.map(rowToComment);
}

export async function addRecordComment(c: Omit<RecordComment, "id" | "createdAt">): Promise<RecordComment> {
  const id = v7();
  await statement(
    `INSERT INTO record_comments (id, author_id, author_name, connection_id, schema_name, table_name, pk_key, body)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, c.authorId, c.authorName, c.connectionId, c.schema, c.table, c.pkKey, c.body);
  return (await statement("SELECT * FROM record_comments WHERE id=?").get<RecordComment>(id))!;
}

export async function getRecordComment(id: string): Promise<RecordComment | null> {
  const r = await statement("SELECT * FROM record_comments WHERE id=?").get(id);
  return r ? rowToComment(r) : null;
}

export async function deleteRecordComment(id: string): Promise<void> {
  await statement("DELETE FROM record_comments WHERE id=?").run(id);
}

function rowToSavedView(r: Row): SavedView {
  return {
    id: r.id as string,
    ownerId: r.owner_id as string,
    shared: !!r.shared,
    connectionId: r.connection_id as string,
    schema: r.schema_name as string,
    table: r.table_name as string,
    name: r.name as string,
    config: JSON.parse((r.config as string) || "{}"),
    createdAt: r.created_at as string,
  };
}

export async function listSavedViews(userId: string, connectionId: string, schema: string, table: string): Promise<SavedView[]> {
  const rows = await statement(
    `SELECT * FROM saved_views
       WHERE connection_id=? AND schema_name=? AND table_name=?
         AND (shared=1 OR owner_id=?)
       ORDER BY name`,
  ).all(connectionId, schema, table, userId);
  return rows.map(rowToSavedView);
}

export async function addSavedView(v: Omit<SavedView, "id" | "createdAt">): Promise<SavedView> {
  const id = v7();
  await statement(
    `INSERT INTO saved_views (id, owner_id, shared, connection_id, schema_name, table_name, name, config)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, v.ownerId, v.shared ? 1 : 0, v.connectionId, v.schema, v.table, v.name, JSON.stringify(v.config));
  return rowToSavedView((await statement("SELECT * FROM saved_views WHERE id=?").get(id))!);
}

export async function patchSavedViewConfig(id: string, patch: Partial<SavedView["config"]>): Promise<SavedView | null> {
  return transaction(async () => {
    await lockKeys(`saved_view:${id}`);
    const row = await statement("SELECT config FROM saved_views WHERE id=?").get<ConfigRow>(id);
    if (!row) return null;
    const merged = { ...JSON.parse(row.config || "{}"), ...patch };
    await statement("UPDATE saved_views SET config=? WHERE id=?").run(JSON.stringify(merged), id);
    return rowToSavedView((await statement("SELECT * FROM saved_views WHERE id=?").get(id))!);
  });
}

export async function getSavedView(id: string): Promise<SavedView | null> {
  const row = await statement("SELECT * FROM saved_views WHERE id=?").get(id);
  return row ? rowToSavedView(row) : null;
}

export async function getSavedViewOwner(id: string): Promise<string | null> {
  const r = await statement("SELECT owner_id FROM saved_views WHERE id=?").get<OwnerRow>(id);
  return r?.owner_id ?? null;
}

export async function deleteSavedView(id: string): Promise<void> {
  await statement("DELETE FROM saved_views WHERE id=?").run(id);
}

export async function countOwnedResources(userId: string): Promise<OwnedResourceCounts> {
  const [sharedDashboards, privateDashboards, privateViews, privateFilters] = await Promise.all([
    count(`SELECT count(*) AS n FROM dashboards WHERE owner_id = ? AND NOT (${PRIVATE_DASHBOARD})`, userId),
    count(`SELECT count(*) AS n FROM dashboards WHERE owner_id = ? AND ${PRIVATE_DASHBOARD}`, userId),
    count("SELECT count(*) AS n FROM explore_views WHERE owner_id = ? AND shared = 0", userId),
    count("SELECT count(*) AS n FROM saved_views WHERE owner_id = ? AND shared = 0", userId),
  ]);
  return { sharedDashboards, privateDashboards, privateViews, privateFilters };
}

export interface CleanupStats {
  userPrefsCount: number;
  userConnPrefsCount: number;
  userTablePrefsCount: number;
  userColumnPrefsCount: number;
  dashboardPinsCount: number;
  savedViewsCount: number;
  commentsCount: number;
  orphanTagsCount: number;
  hasLabel: boolean;
  hasDescription: boolean;
  connectionTagsCount: number;
  tableTagsCount: number;
  tableOverridesCount: number;
  columnOverridesCount: number;
  virtualFksCount: number;
  teamGrantsCount: number;
}

export const cleanupExecutionSchema = z.object({
  scope: z.enum(["global", "connection"]),
  connectionId: z.string().optional(),
  connectionIds: z.array(z.string()).optional(),
  target: z.enum(["currentUser", "allUsers"]).default("currentUser"),
  userId: z.string().optional(),
  userPrefs: z.boolean().optional(),
  dashboardPins: z.boolean().optional(),
  savedViews: z.boolean().optional(),
  comments: z.boolean().optional(),
  orphanTags: z.boolean().optional(),
  labels: z.boolean().optional(),
  tags: z.boolean().optional(),
  preferences: z.boolean().optional(),
  overrides: z.boolean().optional(),
  virtualFks: z.boolean().optional(),
  teamGrants: z.boolean().optional(),
});

export type CleanupExecutionOptions = z.input<typeof cleanupExecutionSchema>;

export interface CleanupResult {
  cleaned: {
    labels?: number;
    tags?: number;
    preferences?: number;
    overrides?: number;
    virtualFks?: number;
    savedViews?: number;
    comments?: number;
    dashboardPins?: number;
    teamGrants?: number;
    orphanTags?: number;
    userPrefs?: number;
  };
  totalCount: number;
}

async function existingConnections(ids: string[]): Promise<ConnectionConfig[]> {
  return (await Promise.all(ids.map((id) => getConnection(id)))).filter((c): c is ConnectionConfig => !!c);
}

export async function getConnectionCleanupStats(connectionIds?: string | string[], userId?: string): Promise<CleanupStats> {
  const ids = Array.isArray(connectionIds) ? connectionIds : connectionIds ? [connectionIds] : [];
  const userWhere = userId ? "WHERE user_id = ?" : "";
  const userParams = userId ? [userId] : [];
  const andUser = (column: string) => (userId ? `AND ${column} = ?` : "");

  const userPrefsCount = await count(`SELECT COUNT(*) AS n FROM user_prefs ${userWhere}`, ...userParams);
  const dashboardPinsCount = await count(`SELECT COUNT(*) AS n FROM dashboard_pins ${userWhere}`, ...userParams);
  const orphanTagsCount = await count(
    `SELECT COUNT(*) AS n FROM tags WHERE id NOT IN (SELECT tag_id FROM connection_tags) AND id NOT IN (SELECT tag_id FROM dashboard_tags) AND id NOT IN (SELECT tag_id FROM team_tags) AND id NOT IN (SELECT tag_id FROM explore_view_tags)`,
  );

  let hasLabel = false;
  let hasDescription = false;
  let connectionTagsCount = 0;
  let tableTagsCount = 0;
  let tableOverridesCount = 0;
  let columnOverridesCount = 0;
  let userConnPrefsCount = 0;
  let userTablePrefsCount = 0;
  let userColumnPrefsCount = 0;
  let virtualFksCount = 0;
  let savedViewsCount = 0;
  let commentsCount = 0;
  let teamGrantsCount = 0;

  if (ids.length > 0) {
    for (const conn of await existingConnections(ids)) {
      if (conn.label && conn.label !== conn.name) hasLabel = true;
      if (conn.description) hasDescription = true;

      connectionTagsCount += await count("SELECT COUNT(*) AS n FROM connection_tags WHERE connection_id = ?", conn.id);
      tableTagsCount += await count(
        "SELECT COUNT(*) AS n FROM table_overrides WHERE connection_id = ? AND tag_ids IS NOT NULL AND tag_ids != '[]'",
        conn.id,
      );
      tableOverridesCount += await count("SELECT COUNT(*) AS n FROM table_overrides WHERE connection_id = ?", conn.id);
      columnOverridesCount += await count("SELECT COUNT(*) AS n FROM column_overrides WHERE connection_id = ?", conn.id);
      userConnPrefsCount += await count(
        `SELECT COUNT(*) AS n FROM user_conn_prefs WHERE connection_id = ? ${andUser("user_id")}`,
        conn.id,
        ...userParams,
      );
      userTablePrefsCount += await count(
        `SELECT COUNT(*) AS n FROM user_table_prefs WHERE connection_id = ? ${andUser("user_id")}`,
        conn.id,
        ...userParams,
      );
      userColumnPrefsCount += await count(
        `SELECT COUNT(*) AS n FROM user_column_prefs WHERE connection_id = ? ${andUser("user_id")}`,
        conn.id,
        ...userParams,
      );
      virtualFksCount += await count(
        "SELECT COUNT(*) AS n FROM virtual_fks WHERE from_connection = ? OR to_connection = ? OR from_connection = ? OR to_connection = ?",
        conn.id,
        conn.id,
        conn.name,
        conn.name,
      );
      savedViewsCount += await count(
        `SELECT COUNT(*) AS n FROM saved_views WHERE connection_id = ? ${andUser("owner_id")}`,
        conn.id,
        ...userParams,
      );
      commentsCount += await count(
        `SELECT COUNT(*) AS n FROM record_comments WHERE connection_id = ? ${andUser("author_id")}`,
        conn.id,
        ...userParams,
      );
      teamGrantsCount += await count("SELECT COUNT(*) AS n FROM team_connections WHERE connection_id = ?", conn.id);
    }
  } else {
    userConnPrefsCount = await count(`SELECT COUNT(*) AS n FROM user_conn_prefs ${userWhere}`, ...userParams);
    userTablePrefsCount = await count(`SELECT COUNT(*) AS n FROM user_table_prefs ${userWhere}`, ...userParams);
    userColumnPrefsCount = await count(`SELECT COUNT(*) AS n FROM user_column_prefs ${userWhere}`, ...userParams);
    savedViewsCount = await count(`SELECT COUNT(*) AS n FROM saved_views ${userWhere ? "WHERE owner_id = ?" : ""}`, ...userParams);
    commentsCount = await count(`SELECT COUNT(*) AS n FROM record_comments ${userWhere ? "WHERE author_id = ?" : ""}`, ...userParams);
  }

  return {
    userPrefsCount,
    userConnPrefsCount,
    userTablePrefsCount,
    userColumnPrefsCount,
    dashboardPinsCount,
    savedViewsCount,
    commentsCount,
    orphanTagsCount,
    hasLabel,
    hasDescription,
    connectionTagsCount,
    tableTagsCount,
    tableOverridesCount,
    columnOverridesCount,
    virtualFksCount,
    teamGrantsCount,
  };
}

async function changes(sql: string, ...params: Param[]): Promise<number> {
  return (await statement(sql).run(...params)).changes;
}

export async function cleanMetadata(opts: CleanupExecutionOptions): Promise<CleanupResult> {
  const validated = cleanupExecutionSchema.parse(opts);
  const {
    scope,
    connectionId,
    connectionIds,
    target = "currentUser",
    userId,
    userPrefs,
    dashboardPins,
    savedViews,
    comments,
    orphanTags,
    labels,
    tags,
    preferences,
    overrides,
    virtualFks,
    teamGrants,
  } = validated;

  const targetIds = connectionIds?.length ? connectionIds : connectionId ? [connectionId] : [];
  const forUser = target === "currentUser" && userId ? userId : null;

  await flushPrefs();
  return transaction(async () => {
    const cleaned: CleanupResult["cleaned"] = {};
    let totalCount = 0;

    if (scope === "connection" && targetIds.length > 0) {
      const conns = await existingConnections(targetIds);
      if (conns.length === 0) throw new Error("No valid connections found");

      for (const conn of conns) {
        if (labels) {
          let n = 0;
          if (conn.label || conn.description) {
            await statement("UPDATE connections SET label = NULL, description = NULL WHERE id = ?").run(conn.id);
            emitConnectionChange(conn.id);
            n += (conn.label ? 1 : 0) + (conn.description ? 1 : 0);
          }
          n += await changes(
            "UPDATE table_overrides SET label = NULL, note = NULL WHERE connection_id = ? AND (label IS NOT NULL OR note IS NOT NULL)",
            conn.id,
          );
          n += await changes(
            "UPDATE column_overrides SET label = NULL, help = NULL WHERE connection_id = ? AND (label IS NOT NULL OR help IS NOT NULL)",
            conn.id,
          );
          cleaned.labels = (cleaned.labels || 0) + n;
          totalCount += n;
        }

        if (tags) {
          let n = 0;
          n += await changes("DELETE FROM connection_tags WHERE connection_id = ?", conn.id);
          n += await changes("UPDATE table_overrides SET tag_ids = NULL WHERE connection_id = ? AND tag_ids IS NOT NULL", conn.id);
          cleaned.tags = (cleaned.tags || 0) + n;
          totalCount += n;
        }

        if (preferences) {
          let n = 0;
          for (const table of ["user_conn_prefs", "user_table_prefs", "user_column_prefs"]) {
            n += forUser
              ? await changes(`DELETE FROM ${table} WHERE connection_id = ? AND user_id = ?`, conn.id, forUser)
              : await changes(`DELETE FROM ${table} WHERE connection_id = ?`, conn.id);
          }
          cleaned.preferences = (cleaned.preferences || 0) + n;
          totalCount += n;
        }

        if (overrides) {
          const n =
            (await changes("DELETE FROM table_overrides WHERE connection_id = ?", conn.id)) +
            (await changes("DELETE FROM column_overrides WHERE connection_id = ?", conn.id));
          cleaned.overrides = (cleaned.overrides || 0) + n;
          totalCount += n;
        }

        if (virtualFks) {
          const n = await changes(
            "DELETE FROM virtual_fks WHERE from_connection = ? OR to_connection = ? OR from_connection = ? OR to_connection = ?",
            conn.id,
            conn.id,
            conn.name,
            conn.name,
          );
          cleaned.virtualFks = (cleaned.virtualFks || 0) + n;
          totalCount += n;
        }

        if (savedViews) {
          const n = forUser
            ? await changes("DELETE FROM saved_views WHERE connection_id = ? AND owner_id = ?", conn.id, forUser)
            : await changes("DELETE FROM saved_views WHERE connection_id = ?", conn.id);
          cleaned.savedViews = (cleaned.savedViews || 0) + n;
          totalCount += n;
        }

        if (comments) {
          const n = forUser
            ? await changes("DELETE FROM record_comments WHERE connection_id = ? AND author_id = ?", conn.id, forUser)
            : await changes("DELETE FROM record_comments WHERE connection_id = ?", conn.id);
          cleaned.comments = (cleaned.comments || 0) + n;
          totalCount += n;
        }

        if (teamGrants) {
          const n = await changes("DELETE FROM team_connections WHERE connection_id = ?", conn.id);
          cleaned.teamGrants = (cleaned.teamGrants || 0) + n;
          totalCount += n;
        }
      }

      if (tags) {
        await pruneOrphanTags();
      }
    } else {
      if (userPrefs) {
        let n = 0;
        for (const table of ["user_prefs", "user_conn_prefs", "user_table_prefs", "user_column_prefs"]) {
          n += forUser ? await changes(`DELETE FROM ${table} WHERE user_id = ?`, forUser) : await changes(`DELETE FROM ${table}`);
        }
        cleaned.userPrefs = n;
        totalCount += n;
      }

      if (dashboardPins) {
        const n = forUser
          ? await changes("DELETE FROM dashboard_pins WHERE user_id = ?", forUser)
          : await changes("DELETE FROM dashboard_pins");
        cleaned.dashboardPins = n;
        totalCount += n;
      }

      if (savedViews) {
        const n = forUser ? await changes("DELETE FROM saved_views WHERE owner_id = ?", forUser) : await changes("DELETE FROM saved_views");
        cleaned.savedViews = n;
        totalCount += n;
      }

      if (comments) {
        const n = forUser
          ? await changes("DELETE FROM record_comments WHERE author_id = ?", forUser)
          : await changes("DELETE FROM record_comments");
        cleaned.comments = n;
        totalCount += n;
      }

      if (orphanTags) {
        const n = await pruneOrphanTags();
        cleaned.orphanTags = n;
        totalCount += n;
      }
    }

    invalidateConnections();
    invalidateAllMemos();

    return { cleaned, totalCount };
  });
}
