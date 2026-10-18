import type { PagedRows } from "@/lib/types/route";
import { v7 } from "@/lib/uuid";
import { createGlobal } from "@/lib/global";
import { z } from "zod";
import type { DashboardPatch } from "@/lib/schemas/dashboard";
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
  Dashboard,
  Panel,
  PanelPosition,
  PanelLayoutItem,
  BlockSpec,
  DashboardOptions,
  AuditRow,
} from "@/lib/types";
import { rowsFromExport, type DashboardExport, type PanelExport, type RowExport } from "@/lib/dashboard-export";
import { runMigrations } from "@/migrations";
import {
  AUDIT_READ_RETENTION_DAYS,
  AUDIT_WRITE_RETENTION_DAYS,
  AUDIT_MAX_ROWS,
  AUDIT_PRUNE_EVERY_N_WRITES,
  AUDIT_VACUUM_THRESHOLD,
  AUDIT_BATCH_SIZE,
  AUDIT_FLUSH_MS,
} from "@/config";
import { createBatcher } from "@/lib/batcher";
import { encrypt, decrypt } from "@/lib/crypto";
import { isDateOnly, dayStart, dayEnd } from "@/lib/date";
import { memo, invalidateAllMemos, startCacheSync } from "./cache";
import { DIALECT, LIKE, jsonEach, lockKeys, outsideTransaction, placeholders, statement, transaction, type Param, type Row } from "./db";
import { logger } from "@/lib/logger";

export { statement, transaction } from "./db";

interface CountRow {
  n: number;
}

interface LabelRow {
  label: string | null;
}

interface PrefsRow {
  prefs: string;
}

interface ValueRow {
  value: string;
}

interface ConfigRow {
  config: string;
}

interface OwnerRow {
  owner_id?: string;
}

interface DashboardIdRow {
  dashboard_id: string;
}

interface PanelDashboardRow {
  dashboard_id?: string;
}

interface MaxRow {
  m: number | null;
}

interface ConnectionIdRow {
  connection_id: string;
}

interface DashboardTeamRow {
  dashboard_id: string;
  team_id: string;
}

export interface OwnedResourceCounts {
  dashboards: number;
  savedViews: number;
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

interface TagJoin {
  table: string;
  column: string;
}

interface TagIdRow {
  id: number;
}

interface TagNameRow {
  name: string;
}

export const CONNECTION_TAGS: TagJoin = { table: "connection_tags", column: "connection_id" };
export const DASHBOARD_TAGS: TagJoin = { table: "dashboard_tags", column: "dashboard_id" };
export const TEAM_TAGS: TagJoin = { table: "team_tags", column: "team_id" };

export function tagsColumn(join: TagJoin, alias: string): string {
  const ids = `SELECT tag_id FROM ${join.table} WHERE ${join.column} = ${alias}.id`;
  if (DIALECT === "postgres") {
    return `(SELECT COALESCE(json_agg(name ORDER BY name), '[]')::text FROM tags WHERE id IN (${ids})) AS tags`;
  }
  return `(SELECT json_group_array(name) FROM (
      SELECT name FROM tags
       WHERE id IN (${ids})
       ORDER BY name
    )) AS tags`;
}

export function tagFilterClause(join: TagJoin, alias: string): string {
  return `EXISTS (SELECT 1 FROM ${join.table}
            WHERE ${join.column} = ${alias}.id
              AND tag_id IN (SELECT id FROM tags WHERE lower(name) = lower(?)))`;
}

async function tagIdFor(name: string): Promise<number | undefined> {
  await statement("INSERT INTO tags (name) VALUES (?) ON CONFLICT DO NOTHING").run(name);
  return (await statement("SELECT id FROM tags WHERE lower(name) = lower(?)").get<TagIdRow>(name))?.id;
}

export async function setTags(join: TagJoin, entityId: string, names: string[]): Promise<void> {
  await transaction(async () => {
    await lockKeys(`${join.table}:${entityId}`);
    await statement(`DELETE FROM ${join.table} WHERE ${join.column} = ?`).run(entityId);
    for (const raw of names) {
      const name = raw.trim();
      if (!name) continue;
      const id = await tagIdFor(name);
      if (id === undefined) continue;
      await statement(`INSERT INTO ${join.table} (${join.column}, tag_id) VALUES (?, ?) ON CONFLICT DO NOTHING`).run(entityId, id);
    }
  });
}

export async function listTagsInUse(join: TagJoin): Promise<string[]> {
  const rows = await statement(`SELECT name FROM tags WHERE id IN (SELECT tag_id FROM ${join.table}) ORDER BY name`).all<TagNameRow>();
  return rows.map((r) => r.name);
}

interface TagIdNameRow {
  id: number;
  name: string;
}

const tagNameById = memo<Promise<Map<number, string>>>(async () => {
  const rows = await statement("SELECT id, name FROM tags").all<TagIdNameRow>();
  return new Map(rows.map((r) => [r.id, r.name]));
});

function tagNamesForIds(tagIds: number[] | null, byId: Map<number, string>): string[] {
  if (!tagIds) return [];
  return tagIds.map((id) => byId.get(id)).filter((name): name is string => !!name);
}

async function resolveTagIds(names: string[]): Promise<number[]> {
  const ids: number[] = [];
  for (const raw of names) {
    const name = raw.trim();
    if (!name) continue;
    const id = await tagIdFor(name);
    if (id !== undefined) ids.push(id);
  }
  tagNameById.invalidate();
  return ids;
}

export const TAG_SUGGESTION_LIMIT = 20;

export async function searchTags(q = "", limit = TAG_SUGGESTION_LIMIT): Promise<string[]> {
  const term = q.trim();
  const rows = term
    ? await statement(`SELECT name FROM tags WHERE name ${LIKE} ? ESCAPE '\\' ORDER BY name LIMIT ?`).all<TagNameRow>(
        `${likeEscape(term)}%`,
        limit,
      )
    : await statement("SELECT name FROM tags ORDER BY name LIMIT ?").all<TagNameRow>(limit);
  return rows.map((r) => r.name);
}

export async function pruneOrphanTags(): Promise<number> {
  const res = await statement(
    `DELETE FROM tags WHERE id NOT IN (
       SELECT tag_id FROM connection_tags
       UNION SELECT tag_id FROM dashboard_tags
       UNION SELECT tag_id FROM team_tags
     )`,
  ).run();
  return res.changes;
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

type ConnectionChangeListener = (connectionId: string) => void;

interface ConnectionWatch {
  fingerprints: Map<string, string> | null;
  listeners: Set<ConnectionChangeListener>;
}

const connectionWatch = createGlobal<ConnectionWatch>("metadata.connection.watch", () => ({
  fingerprints: null,
  listeners: new Set(),
}));

export function onConnectionChange(listener: ConnectionChangeListener): void {
  connectionWatch.listeners.add(listener);
}

function noticeConnectionChanges(conns: ConnectionConfig[]): void {
  const next = new Map(conns.map((c) => [c.id, JSON.stringify(c)]));
  const prev = connectionWatch.fingerprints;
  connectionWatch.fingerprints = next;
  if (!prev) return;
  for (const [id, fingerprint] of prev) {
    if (next.get(id) === fingerprint) continue;
    for (const listener of connectionWatch.listeners) {
      try {
        listener(id);
      } catch (err) {
        logger.warn({ err, connectionId: id }, "connection change listener failed");
      }
    }
  }
}

const allConnections = memo<Promise<ConnectionConfig[]>>(async () => {
  const rows = await statement(`SELECT c.*, ${tagsColumn(CONNECTION_TAGS, "c")} FROM connections c ORDER BY c.created_at`).all();
  const conns = rows.map(rowToConnection);
  noticeConnectionChanges(conns);
  return conns;
});

const connectionsByKey = memo<Promise<Map<string, ConnectionConfig>>>(async () => {
  const all = await allConnections();
  const byKey = new Map<string, ConnectionConfig>();
  for (const c of all) byKey.set(c.name.toLowerCase(), c);
  for (const c of all) byKey.set(c.name, c);
  for (const c of all) byKey.set(c.id, c);
  return byKey;
});

function invalidateConnections(): void {
  allConnections.invalidate();
  connectionsByKey.invalidate();
}

export interface ConnectionPickerRow {
  id: string;
  name: string;
  label: string;
  engine: DbEngine;
  database: string;
  tags: string[];
  readOnly: boolean;
}

function rowToPicker(r: Row): ConnectionPickerRow {
  return {
    id: r.id as string,
    name: r.name as string,
    label: (r.label as string | null) || (r.name as string),
    engine: r.engine as DbEngine,
    database: r.database as string,
    tags: r.tags ? JSON.parse(r.tags as string) : [],
    readOnly: !!r.read_only,
  };
}

const PICKER_COLUMNS = `c.id, c.name, c.label, c.engine, c.database, c.read_only, ${tagsColumn(CONNECTION_TAGS, "c")}`;

function likeEscape(s: string): string {
  return s.replace(/[\\%_]/g, "\\$&");
}

export interface ConnectionOptionQuery {
  q: string | undefined;
  tags: string[];

  readable: "all" | Set<string>;
  limit: number;
}

export async function listConnectionOptions(opts: ConnectionOptionQuery): Promise<PagedRows<ConnectionPickerRow>> {
  const term = opts.q?.trim();
  const tags = opts.tags?.filter(Boolean) ?? [];
  const clauses = ["c.disabled = 0"];
  const params: string[] = [];

  if (term) {
    clauses.push(`(c.name ${LIKE} ? ESCAPE '\\' OR c.label ${LIKE} ? ESCAPE '\\' OR c.database ${LIKE} ? ESCAPE '\\')`);
    params.push(`%${likeEscape(term)}%`, `%${likeEscape(term)}%`, `%${likeEscape(term)}%`);
  }

  for (const tag of tags) {
    clauses.push(tagFilterClause(CONNECTION_TAGS, "c"));
    params.push(tag);
  }
  if (opts.readable !== "all") {
    if (opts.readable.size === 0) return { rows: [], total: 0 };
    clauses.push(`c.id IN (${placeholders(opts.readable.size)})`);
    params.push(...opts.readable);
  }

  const where = `WHERE ${clauses.join(" AND ")}`;
  const total = await count(`SELECT COUNT(*) AS n FROM connections c ${where}`, ...params);
  const rows = (
    await statement(`SELECT ${PICKER_COLUMNS} FROM connections c ${where} ORDER BY c.created_at LIMIT ?`).all(...params, opts.limit)
  ).map(rowToPicker);
  return { rows, total };
}

export async function getConnectionOption(idOrName: string): Promise<ConnectionPickerRow | null> {
  const byId = await statement(`SELECT ${PICKER_COLUMNS} FROM connections c WHERE c.id = ? AND c.disabled = 0`).get(idOrName);
  if (byId) return rowToPicker(byId);
  const byName = await statement(`SELECT ${PICKER_COLUMNS} FROM connections c WHERE c.name = ? AND c.disabled = 0`).get(idOrName);
  return byName ? rowToPicker(byName) : null;
}

export async function listConnections(names?: string[]): Promise<ConnectionConfig[]> {
  const all = await allConnections();
  if (names && names.length > 0) {
    const wanted = new Set(names);
    const wantedLower = new Set(names.map((n) => n.toLowerCase()));
    return all.filter((c) => wanted.has(c.name) || wanted.has(c.id) || wantedLower.has(c.name.toLowerCase()));
  }
  return all;
}

export async function getConnection(idOrName: string): Promise<ConnectionConfig | null> {
  return (await connectionsByKey()).get(idOrName) ?? null;
}

export function listConnectionTags(): Promise<string[]> {
  return listTagsInUse(CONNECTION_TAGS);
}

export async function listConnectionsByTags(tags: string[]): Promise<ConnectionConfig[]> {
  if (tags.length === 0) return allConnections();
  const where = tags.map(() => tagFilterClause(CONNECTION_TAGS, "c")).join(" AND ");
  const rows = await statement(
    `SELECT c.*, ${tagsColumn(CONNECTION_TAGS, "c")} FROM connections c WHERE ${where} ORDER BY c.created_at`,
  ).all(...tags);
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
  invalidateConnections();
  return getConnection(id);
}

export async function deleteConnection(id: string): Promise<void> {
  await transaction(async () => {
    await statement("DELETE FROM team_connections WHERE connection_id = ?").run(id);
    await statement("DELETE FROM connections WHERE id = ?").run(id);
  });
  invalidateConnections();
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
  await statement(UPSERT_USER_COLUMN_PREF).run(userId, connectionId, schema, table, column, hidden ? 1 : 0);
}

export async function setUserColumnPrefs(
  userId: string,
  connectionId: string,
  schema: string,
  table: string,
  columns: ColumnHiddenPref[],
): Promise<void> {
  await transaction(async () => {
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

export async function setUserTablePref(
  userId: string,
  connectionId: string,
  schema: string,
  table: string,
  key: string,
  value: unknown,
): Promise<void> {
  await transaction(async () => {
    await lockKeys(`user_table_prefs:${JSON.stringify([userId, connectionId, schema, table])}`);
    const current = await getUserTablePrefs(userId, connectionId, schema, table);
    current[key] = value;
    await statement(
      `INSERT INTO user_table_prefs (user_id, connection_id, schema_name, table_name, prefs)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (user_id, connection_id, schema_name, table_name)
         DO UPDATE SET prefs=excluded.prefs`,
    ).run(userId, connectionId, schema, table, JSON.stringify(current));
  });
}

function parsePrefValue(row: ValueRow | undefined): unknown {
  if (!row) return null;
  try {
    return JSON.parse(row.value);
  } catch {
    return null;
  }
}

async function readPrefWithLegacyKey(
  key: string,
  read: (key: string) => Promise<ValueRow | undefined>,
  migrate: (value: string) => Promise<void>,
) {
  const row = await read(key);
  if (row || key === key.toLowerCase()) return parsePrefValue(row);
  const legacy = await read(key.toLowerCase());
  if (legacy) await migrate(legacy.value);
  return parsePrefValue(legacy);
}

export async function getUserPref(userId: string, key: string): Promise<unknown> {
  return readPrefWithLegacyKey(
    key,
    (k) => statement("SELECT value FROM user_prefs WHERE user_id=? AND key=?").get<ValueRow>(userId, k),
    async (value) => {
      await statement("INSERT INTO user_prefs (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT (user_id, key) DO NOTHING").run(
        userId,
        key,
        value,
      );
    },
  );
}

export async function setUserPref(userId: string, key: string, value: unknown): Promise<void> {
  await statement(
    `INSERT INTO user_prefs (user_id, key, value)
       VALUES (?, ?, ?)
       ON CONFLICT (user_id, key)
       DO UPDATE SET value=excluded.value`,
  ).run(userId, key, JSON.stringify(value));
}

export async function getUserConnPref(userId: string, connectionId: string, key: string): Promise<unknown> {
  return readPrefWithLegacyKey(
    key,
    (k) =>
      statement("SELECT value FROM user_conn_prefs WHERE user_id=? AND connection_id=? AND key=?").get<ValueRow>(userId, connectionId, k),
    async (value) => {
      await statement(
        `INSERT INTO user_conn_prefs (user_id, connection_id, key, value) VALUES (?, ?, ?, ?)
           ON CONFLICT (user_id, connection_id, key) DO NOTHING`,
      ).run(userId, connectionId, key, value);
    },
  );
}

export async function setUserConnPref(userId: string, connectionId: string, key: string, value: unknown): Promise<void> {
  await statement(
    `INSERT INTO user_conn_prefs (user_id, connection_id, key, value)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (user_id, connection_id, key)
       DO UPDATE SET value=excluded.value`,
  ).run(userId, connectionId, key, JSON.stringify(value));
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

function rowToPanel(r: Row): Panel {
  return {
    id: r.id as string,
    dashboardId: r.dashboard_id as string,
    spec: JSON.parse(r.chart_spec as string) as BlockSpec,
    x: r.x as number,
    y: r.y as number,
    w: r.w as number,
    h: r.h as number,
  };
}

function rowToDashboard(r: Row, panels: Panel[], teamIds: string[]): Dashboard {
  return {
    id: r.id as string,
    name: r.name as string,
    refreshSeconds: r.refresh_seconds as number | null,
    createdAt: r.created_at as string,
    ownerId: (r.owner_id as string) || "",
    options: r.options ? (JSON.parse(r.options as string) as DashboardOptions) : {},
    shared: r.shared === undefined ? true : !!r.shared,
    tags: r.tags ? (JSON.parse(r.tags as string) as string[]) : [],
    teamIds,
    variables: JSON.parse((r.variables as string) || "[]") as Dashboard["variables"],
    panels,
  };
}

async function panelsByDashboard(ids: string[]): Promise<Map<string, Panel[]>> {
  if (ids.length === 0) return new Map();
  const rows = await statement(`SELECT * FROM panels WHERE dashboard_id IN (${placeholders(ids.length)})`).all(...ids);
  return Map.groupBy(rows.map(rowToPanel), (p) => p.dashboardId);
}

async function dashboardTeamsByDashboard(ids: string[]): Promise<Map<string, string[]>> {
  if (ids.length === 0) return new Map();
  const rows = await statement(
    `SELECT dashboard_id, team_id FROM dashboard_teams WHERE dashboard_id IN (${placeholders(ids.length)})`,
  ).all<DashboardTeamRow>(...ids);
  return new Map(
    Map.groupBy(rows, (r) => r.dashboard_id)
      .entries()
      .map(([dashboardId, group]) => [dashboardId, group.map((r) => r.team_id)] as const),
  );
}

export interface ListDashboardsOptions {
  userId: string;
  isAdmin?: boolean;
  q?: string;
  tags?: string[];
  pinnedOnly?: boolean;
  limit?: number;
  offset?: number;
}

export interface DashboardPage {
  rows: Dashboard[];
  total: number;
}

const PANEL_CONNECTIONS =
  DIALECT === "postgres"
    ? jsonEach("p.chart_spec::jsonb -> 'query' -> 'connections'", "jc")
    : "json_each(p.chart_spec, '$.query.connections') jc";

const HAS_READABLE_PANEL = `(
  d.owner_id = ?
  OR NOT EXISTS (SELECT 1 FROM panels p WHERE p.dashboard_id = d.id)
  OR EXISTS (
    SELECT 1 FROM panels p
     WHERE p.dashboard_id = d.id
       AND NOT EXISTS (
         SELECT 1 FROM ${PANEL_CONNECTIONS}
          WHERE NOT EXISTS (
            SELECT 1 FROM connections c
              JOIN team_connections tc ON tc.connection_id = c.id
              JOIN team_members tm ON tm.team_id = tc.team_id
             WHERE (c.name = jc.value OR c.id = jc.value) AND tm.user_id = ?
          )
       )
  )
)`;

export async function listDashboards(opts: ListDashboardsOptions): Promise<DashboardPage> {
  const { userId, isAdmin = false, q, tags = [], pinnedOnly = false, limit = 50, offset = 0 } = opts;
  const where: string[] = [];
  const params: string[] = [];
  if (pinnedOnly) {
    where.push("EXISTS (SELECT 1 FROM dashboard_pins p WHERE p.dashboard_id = d.id AND p.user_id = ?)");
    params.push(userId);
  }
  if (!isAdmin) {
    where.push(
      `(d.shared = 1 OR d.owner_id = ? OR d.id IN (
        SELECT dt.dashboard_id FROM dashboard_teams dt JOIN team_members tm ON tm.team_id = dt.team_id WHERE tm.user_id = ?
      ))`,
    );
    params.push(userId, userId);
    where.push(HAS_READABLE_PANEL);
    params.push(userId, userId);
  }
  if (q?.trim()) {
    where.push("LOWER(d.name) LIKE ?");
    params.push(`%${q.trim().toLowerCase()}%`);
  }
  for (const tag of tags) {
    where.push(tagFilterClause(DASHBOARD_TAGS, "d"));
    params.push(tag);
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const total = await count(`SELECT COUNT(*) AS n FROM dashboards d ${whereSql}`, ...params);
  const rows = await statement(
    `SELECT d.*, ${tagsColumn(DASHBOARD_TAGS, "d")} FROM dashboards d ${whereSql} ORDER BY d.created_at DESC LIMIT ? OFFSET ?`,
  ).all(...params, limit, offset);

  const ids = rows.map((r) => r.id as string);
  const [panels, teams] = await Promise.all([panelsByDashboard(ids), dashboardTeamsByDashboard(ids)]);
  return {
    rows: rows.map((r) => rowToDashboard(r, panels.get(r.id as string) ?? [], teams.get(r.id as string) ?? [])),
    total,
  };
}

export async function getDashboard(id: string): Promise<Dashboard | null> {
  const r = await statement(`SELECT d.*, ${tagsColumn(DASHBOARD_TAGS, "d")} FROM dashboards d WHERE d.id = ?`).get(id);
  if (!r) return null;
  const [panels, teams] = await Promise.all([panelsByDashboard([id]), dashboardTeamsByDashboard([id])]);
  return rowToDashboard(r, panels.get(id) ?? [], teams.get(id) ?? []);
}

export async function getDashboardOwner(id: string): Promise<string | null> {
  const r = await statement("SELECT owner_id FROM dashboards WHERE id = ?").get<OwnerRow>(id);
  return r?.owner_id ?? null;
}

export function listDashboardTags(): Promise<string[]> {
  return listTagsInUse(DASHBOARD_TAGS);
}

export interface AddDashboardInput {
  name: string;
  ownerId: string;
  refreshSeconds?: number | null;
  shared?: boolean;
  tags?: string[];
  teamIds?: string[];
  variables?: Dashboard["variables"];
  options?: DashboardOptions;
}

async function insertDashboardTeams(dashboardId: string, teamIds: string[]): Promise<void> {
  for (const teamId of teamIds) {
    await statement("INSERT INTO dashboard_teams (dashboard_id, team_id) VALUES (?, ?)").run(dashboardId, teamId);
  }
}

export async function addDashboard(input: AddDashboardInput): Promise<Dashboard> {
  const id = v7();
  await transaction(async () => {
    await statement(
      "INSERT INTO dashboards (id, name, refresh_seconds, owner_id, shared, variables, options) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(
      id,
      input.name,
      input.refreshSeconds ?? null,
      input.ownerId,
      input.shared === false ? 0 : 1,
      JSON.stringify(input.variables ?? []),
      JSON.stringify(input.options ?? {}),
    );
    await setTags(DASHBOARD_TAGS, id, input.tags ?? []);
    await insertDashboardTeams(id, input.teamIds ?? []);
  });
  return (await getDashboard(id))!;
}

export type UpdateDashboardFields = DashboardPatch;

export async function updateDashboard(id: string, fields: UpdateDashboardFields): Promise<void> {
  await transaction(async () => {
    await lockKeys(`dashboard:${id}`);
    const existing = await getDashboard(id);
    if (!existing) return;
    await statement("UPDATE dashboards SET name = ?, refresh_seconds = ?, variables = ?, shared = ?, options = ? WHERE id = ?").run(
      fields.name ?? existing.name,
      fields.refreshSeconds === undefined ? existing.refreshSeconds : fields.refreshSeconds,
      JSON.stringify(fields.variables ?? existing.variables),
      (fields.shared ?? existing.shared) ? 1 : 0,
      JSON.stringify({ ...existing.options, ...fields.options }),
      id,
    );
    if (fields.tags !== undefined) await setTags(DASHBOARD_TAGS, id, fields.tags);
    if (fields.teamIds !== undefined) {
      await statement("DELETE FROM dashboard_teams WHERE dashboard_id = ?").run(id);
      await insertDashboardTeams(id, fields.teamIds);
    }
  });
}

export async function countOwnedResources(userId: string): Promise<OwnedResourceCounts> {
  const [dashboards, savedViews] = await Promise.all([
    count("SELECT count(*) AS n FROM dashboards WHERE owner_id = ?", userId),
    count("SELECT count(*) AS n FROM saved_views WHERE owner_id = ?", userId),
  ]);
  return { dashboards, savedViews };
}

export async function deleteDashboard(id: string): Promise<void> {
  await transaction(async () => {
    await statement("DELETE FROM panels WHERE dashboard_id = ?").run(id);
    await statement("DELETE FROM dashboard_pins WHERE dashboard_id = ?").run(id);
    await statement("DELETE FROM dashboard_teams WHERE dashboard_id = ?").run(id);
    await statement("DELETE FROM dashboard_versions WHERE dashboard_id = ?").run(id);
    await statement("DELETE FROM dashboards WHERE id = ?").run(id);
  });
}

export async function listPinnedDashboardIds(userId: string): Promise<Set<string>> {
  const rows = await statement("SELECT dashboard_id FROM dashboard_pins WHERE user_id = ?").all<DashboardIdRow>(userId);
  return new Set(rows.map((r) => r.dashboard_id));
}

export async function setDashboardPinned(userId: string, dashboardId: string, pinned: boolean): Promise<void> {
  if (pinned) {
    await statement("INSERT INTO dashboard_pins (user_id, dashboard_id) VALUES (?, ?) ON CONFLICT DO NOTHING").run(userId, dashboardId);
  } else {
    await statement("DELETE FROM dashboard_pins WHERE user_id = ? AND dashboard_id = ?").run(userId, dashboardId);
  }
}

const INSERT_PANEL = "INSERT INTO panels (id, dashboard_id, chart_spec, x, y, w, h) VALUES (?, ?, ?, ?, ?, ?, ?)";

export async function addPanel(id: string, dashboardId: string, spec: BlockSpec, pos?: PanelPosition): Promise<Panel> {
  const p = pos ?? { x: 0, y: 0, w: 6, h: 8 };
  await statement(INSERT_PANEL).run(id, dashboardId, JSON.stringify(spec), p.x, p.y, p.w, p.h);
  return { id, dashboardId, spec, ...p };
}

export async function getPanelDashboardId(id: string): Promise<string | null> {
  const r = await statement("SELECT dashboard_id FROM panels WHERE id = ?").get<PanelDashboardRow>(id);
  return r?.dashboard_id ?? null;
}

export interface UpdatePanelFields {
  spec: BlockSpec | undefined;
  x: number | undefined;
  y: number | undefined;
  w: number | undefined;
  h: number | undefined;
}

export async function updatePanel(id: string, fields: UpdatePanelFields): Promise<void> {
  await transaction(async () => {
    await lockKeys(`panel:${id}`);
    const r = await statement("SELECT * FROM panels WHERE id = ?").get(id);
    if (!r) return;
    const cur = rowToPanel(r);
    await statement("UPDATE panels SET chart_spec=?, x=?, y=?, w=?, h=? WHERE id=?").run(
      JSON.stringify(fields.spec ?? cur.spec),
      fields.x ?? cur.x,
      fields.y ?? cur.y,
      fields.w ?? cur.w,
      fields.h ?? cur.h,
      id,
    );
  });
}

export async function deletePanel(id: string): Promise<void> {
  await statement("DELETE FROM panels WHERE id = ?").run(id);
}

export async function updatePanelLayout(dashboardId: string, items: PanelLayoutItem[]): Promise<void> {
  await transaction(async () => {
    for (const it of items) {
      await statement("UPDATE panels SET x=?, y=?, w=?, h=? WHERE id=? AND dashboard_id=?").run(it.x, it.y, it.w, it.h, it.id, dashboardId);
    }
  });
}

const DASHBOARD_VERSION_CAP = 100;

export interface DashboardVersionRow {
  id: number;
  dashboardId: string;
  createdAt: string;
  createdBy: string | null;
  snapshot: DashboardExport;
}

function rowToDashboardVersion(r: Row): DashboardVersionRow {
  return {
    id: r.id as number,
    dashboardId: r.dashboard_id as string,
    createdAt: r.created_at as string,
    createdBy: (r.created_by as string) || null,
    snapshot: JSON.parse(r.snapshot as string) as DashboardExport,
  };
}

export async function addDashboardVersion(dashboardId: string, createdBy: string | null, snapshot: DashboardExport): Promise<void> {
  await transaction(async () => {
    await lockKeys(`dashboard_versions:${dashboardId}`);
    await statement("INSERT INTO dashboard_versions (dashboard_id, created_by, snapshot) VALUES (?, ?, ?)").run(
      dashboardId,
      createdBy,
      JSON.stringify(snapshot),
    );
    const maxId = (await statement("SELECT MAX(id) AS m FROM dashboard_versions WHERE dashboard_id = ?").get<MaxRow>(dashboardId))?.m;
    if (maxId != null) {
      await statement("DELETE FROM dashboard_versions WHERE dashboard_id = ? AND id <= ?").run(dashboardId, maxId - DASHBOARD_VERSION_CAP);
    }
  });
}

export async function listDashboardVersions(dashboardId: string): Promise<DashboardVersionRow[]> {
  const rows = await statement("SELECT * FROM dashboard_versions WHERE dashboard_id = ? ORDER BY id DESC").all(dashboardId);
  return rows.map(rowToDashboardVersion);
}

export async function getDashboardVersion(dashboardId: string, versionId: number): Promise<DashboardVersionRow | null> {
  const r = await statement("SELECT * FROM dashboard_versions WHERE dashboard_id = ? AND id = ?").get(dashboardId, versionId);
  return r ? rowToDashboardVersion(r) : null;
}

async function insertPanels(dashboardId: string, panels: PanelExport[], panelIds: string[]): Promise<void> {
  for (const [i, p] of panels.entries()) {
    await statement(INSERT_PANEL).run(panelIds[i] ?? v7(), dashboardId, JSON.stringify(p.spec), p.x, p.y, p.w, p.h);
  }
}

export async function restoreDashboardVersion(dashboardId: string, versionId: number): Promise<boolean> {
  return transaction(async () => {
    await lockKeys(`dashboard:${dashboardId}`);
    const version = await getDashboardVersion(dashboardId, versionId);
    if (!version) return false;
    const { snapshot } = version;
    const existing = await getDashboard(dashboardId);
    if (!existing) return false;
    const panelIds = snapshot.panels.map(() => v7());
    const options: DashboardOptions = { ...existing.options, rows: rowsFromExport(snapshot, panelIds) };
    if (snapshot.showDatetime !== undefined) options.showDatetime = snapshot.showDatetime;
    if (snapshot.datetimeDefault !== undefined) options.datetimeDefault = snapshot.datetimeDefault;
    await statement("UPDATE dashboards SET name=?, refresh_seconds=?, variables=?, options=? WHERE id=?").run(
      snapshot.name,
      snapshot.refreshSeconds,
      JSON.stringify(snapshot.variables),
      JSON.stringify(options),
      dashboardId,
    );
    await statement("DELETE FROM panels WHERE dashboard_id=?").run(dashboardId);
    await insertPanels(dashboardId, snapshot.panels, panelIds);
    return true;
  });
}

export interface ImportDashboardInput {
  name: string;
  ownerId: string;
  refreshSeconds: number | null | undefined;
  shared: boolean | undefined;
  tags: string[] | undefined;
  teamIds: string[] | undefined;
  options: DashboardOptions | undefined;
  variables: Dashboard["variables"];
  rows?: RowExport[] | undefined;
  panels: PanelExport[];
}

export async function importDashboard(input: ImportDashboardInput): Promise<Dashboard> {
  const id = v7();
  await transaction(async () => {
    const panelIds = input.panels.map(() => v7());
    const rows = rowsFromExport(input, panelIds);
    await statement(
      "INSERT INTO dashboards (id, name, refresh_seconds, owner_id, shared, options, variables) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(
      id,
      input.name,
      input.refreshSeconds ?? null,
      input.ownerId,
      input.shared === false ? 0 : 1,
      JSON.stringify({ ...input.options, ...(rows.length > 0 && { rows }) }),
      JSON.stringify(input.variables),
    );
    await setTags(DASHBOARD_TAGS, id, input.tags ?? []);
    await insertDashboardTeams(id, input.teamIds ?? []);
    await insertPanels(id, input.panels, panelIds);
  });
  return (await getDashboard(id))!;
}

const SYSTEM_ACTOR = "system";

const AUDIT_COLUMNS = "(actor, action, sql, connections, row_count, duration_ms, error)";

type AuditInsertRow = [
  actor: string,
  action: string,
  sql: string | null,
  connections: string | null,
  rowCount: number | null,
  durationMs: number | null,
  error: string | null,
];

const AUDIT_INSERT_CHUNK = 500;

const auditBatch = createGlobal("metadata.audit.batch", () =>
  createBatcher<AuditInsertRow>({
    size: AUDIT_BATCH_SIZE,
    intervalMs: AUDIT_FLUSH_MS,
    flush: writeAuditRows,
    onError: (err, rows) => logger.error({ err, rows: rows.length, component: "audit" }, "failed to write audit rows"),
  }),
);

function writeAuditRows(rows: AuditInsertRow[]): Promise<void> {
  return outsideTransaction(async () => {
    for (let i = 0; i < rows.length; i += AUDIT_INSERT_CHUNK) {
      const chunk = rows.slice(i, i + AUDIT_INSERT_CHUNK);
      const values = chunk.map((r) => `(${placeholders(r.length)})`).join(", ");
      await statement(`INSERT INTO audit_log ${AUDIT_COLUMNS} VALUES ${values}`).run(...chunk.flat());
    }
    await maybePruneAudit(rows.length);
  });
}

export interface AuditEntry {
  actor?: string;
  action: string;
  sql?: string | null;
  connections?: string[] | null;
  rowCount?: number | null;
  durationMs?: number | null;
  error?: string | null;
}

export function logAudit(entry: AuditEntry): void {
  auditBatch.add([
    entry.actor || SYSTEM_ACTOR,
    entry.action,
    entry.sql ?? null,
    entry.connections ? JSON.stringify(entry.connections) : null,
    entry.rowCount ?? null,
    entry.durationMs == null ? null : Math.round(entry.durationMs),
    entry.error ?? null,
  ]);
}

export function flushAudit(): Promise<void> {
  return auditBatch.flush();
}

export interface AuditFilters {
  actor?: string;
  action?: string;
  connection?: string;
  errorsOnly?: boolean;

  from?: string;
  to?: string;
  scope?: AuditScopeFilter;
}

interface AuditScopeFilter {
  actorIds: string[];
  connectionIds: string[];
}

interface AuditWhere {
  clause: string;
  params: Param[];
}

function buildAuditWhere(filters: AuditFilters): AuditWhere {
  const where: string[] = [];
  const params: Param[] = [];
  if (filters.actor) {
    where.push("a.actor = ?");
    params.push(filters.actor);
  }
  if (filters.action) {
    where.push("a.action = ?");
    params.push(filters.action);
  }
  if (filters.connection) {
    where.push(`a.connections LIKE ? ESCAPE '\\'`);
    params.push(`%"${likeEscape(filters.connection)}"%`);
  }
  if (filters.errorsOnly) {
    where.push("a.error IS NOT NULL");
  }
  if (filters.from) {
    where.push("a.created_at >= ?");
    params.push(isDateOnly(filters.from) ? dayStart(filters.from) : filters.from);
  }
  if (filters.to) {
    where.push("a.created_at <= ?");
    params.push(isDateOnly(filters.to) ? dayEnd(filters.to) : filters.to);
  }
  if (filters.scope) {
    const { actorIds, connectionIds } = filters.scope;
    const parts: string[] = [];
    if (actorIds.length > 0) {
      parts.push(`a.actor IN (${placeholders(actorIds.length)})`);
      params.push(...actorIds);
    }
    if (connectionIds.length > 0) {
      parts.push(`EXISTS (SELECT 1 FROM ${jsonEach("a.connections", "je")} WHERE je.value IN (${placeholders(connectionIds.length)}))`);
      params.push(...connectionIds);
    }
    where.push(parts.length > 0 ? `(${parts.join(" OR ")})` : "0 = 1");
  }
  return { clause: where.length > 0 ? `WHERE ${where.join(" AND ")}` : "", params };
}

const AUDIT_CONNECTION_NAMES =
  DIALECT === "postgres"
    ? `(SELECT COALESCE(json_agg(COALESCE(c.label, c.name, je.value)), '[]')::text
          FROM ${jsonEach("a.connections", "je")}
          LEFT JOIN connections c ON c.id = je.value)`
    : `(SELECT json_group_array(COALESCE(c.label, c.name, je.value))
          FROM json_each(a.connections) je
          LEFT JOIN connections c ON c.id = je.value)`;

export async function listAudit(limit = 200, offset = 0, filters: AuditFilters = {}): Promise<AuditRow[]> {
  await flushAudit();
  const { clause, params } = buildAuditWhere(filters);
  return statement(
    `SELECT a.*,
            u.email AS actor_email,
            ${AUDIT_CONNECTION_NAMES} AS connection_names
     FROM audit_log a
     LEFT JOIN users u ON u.id = a.actor
     ${clause}
     ORDER BY a.id DESC LIMIT ? OFFSET ?`,
  ).all<AuditRow>(...params, limit, offset);
}

const AUDIT_READ_ACTIONS = ["query", "query_cached", "federated_query"];

let writesSincePrune = 0;

async function maybePruneAudit(writes: number): Promise<void> {
  if (AUDIT_PRUNE_EVERY_N_WRITES <= 0) return;
  writesSincePrune += writes;
  if (writesSincePrune < AUDIT_PRUNE_EVERY_N_WRITES) return;
  writesSincePrune = 0;
  try {
    await pruneAuditRows();
  } catch {}
}

function cutoff(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().replace("T", " ").slice(0, 19);
}

export async function pruneAudit(): Promise<number> {
  await flushAudit();
  return pruneAuditRows();
}

async function pruneAuditRows(): Promise<number> {
  const before = await countAuditRows();
  if (before === 0) return 0;
  const reads = placeholders(AUDIT_READ_ACTIONS.length);

  let removed = 0;
  if (AUDIT_READ_RETENTION_DAYS > 0) {
    removed += (
      await statement(`DELETE FROM audit_log WHERE created_at < ? AND error IS NULL AND action IN (${reads})`).run(
        cutoff(AUDIT_READ_RETENTION_DAYS),
        ...AUDIT_READ_ACTIONS,
      )
    ).changes;
  }
  if (AUDIT_WRITE_RETENTION_DAYS > 0) {
    removed += (
      await statement(`DELETE FROM audit_log WHERE created_at < ? AND (error IS NOT NULL OR action NOT IN (${reads}))`).run(
        cutoff(AUDIT_WRITE_RETENTION_DAYS),
        ...AUDIT_READ_ACTIONS,
      )
    ).changes;
  }

  if (AUDIT_MAX_ROWS > 0) {
    const remaining = before - removed;
    if (remaining > AUDIT_MAX_ROWS) {
      const maxId = (await statement("SELECT MAX(id) AS m FROM audit_log").get<MaxRow>())?.m;
      if (maxId != null) {
        removed += (await statement("DELETE FROM audit_log WHERE id <= ?").run(maxId - AUDIT_MAX_ROWS)).changes;
      }
    }
  }

  if (DIALECT === "sqlite" && removed > 0 && removed / before >= AUDIT_VACUUM_THRESHOLD) {
    await statement("VACUUM").run();
  }
  return removed;
}

function countAuditRows(filters: AuditFilters = {}): Promise<number> {
  const { clause, params } = buildAuditWhere(filters);
  return count(`SELECT COUNT(*) AS n FROM audit_log a ${clause}`, ...params);
}

export async function countAudit(filters: AuditFilters = {}): Promise<number> {
  await flushAudit();
  return countAuditRows(filters);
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
    `SELECT COUNT(*) AS n FROM tags WHERE id NOT IN (SELECT tag_id FROM connection_tags) AND id NOT IN (SELECT tag_id FROM dashboard_tags) AND id NOT IN (SELECT tag_id FROM team_tags)`,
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
