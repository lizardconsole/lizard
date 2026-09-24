import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { unlink } from "node:fs/promises";
import { dirname } from "node:path";
import { v7 } from "@/lib/uuid";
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
  ColumnOverrideExtra,
  ColumnOptionEntry,
  RecordComment,
  SavedView,
  Dashboard,
  Panel,
  PanelPosition,
  PanelLayoutItem,
  PanelWithSpec,
  BlockSpec,
  DashboardOptions,
  AuditRow,
  HistoryRow,
  HistoryAction,
} from "@/lib/types";
import type { DashboardExport } from "@/lib/dashboard-export";
import type { FilterCondition, Combinator } from "@/lib/data/filters";
import { MIGRATIONS, runMigrations } from "@/migrations";
import {
  AUDIT_READ_RETENTION_DAYS,
  AUDIT_WRITE_RETENTION_DAYS,
  AUDIT_MAX_ROWS,
  AUDIT_PRUNE_EVERY_N_WRITES,
  AUDIT_VACUUM_THRESHOLD,
  AUDIT_BATCH_SIZE,
  AUDIT_FLUSH_MS,
  EXPORT_JOB_TTL_MINUTES,
  EXPORT_JOB_STALE_MINUTES,
  HISTORY_MAX_REVISIONS_PER_ROW,
} from "@/config";
import { metadataPath } from "@/lib/runtime-paths";
import { createBatcher } from "@/lib/batcher";
import { encrypt, decrypt } from "@/lib/crypto";
import { isDateOnly, dayStart, dayEnd } from "@/lib/day-bounds";
import { createStatementCache, memo, invalidateAllMemos } from "./cache";

const DB_PATH = metadataPath();

let db: DatabaseSync | null = null;

function getDb(): DatabaseSync {
  if (db) return db;
  mkdirSync(dirname(DB_PATH), { recursive: true });
  db = new DatabaseSync(DB_PATH);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  return db;
}

export function getMetaDb(): DatabaseSync {
  return getDb();
}

export function transaction<T>(fn: () => T): T {
  const db = getDb();
  db.exec("BEGIN");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export function initMetadataDb(): void {
  const db = getDb();
  runMigrations(db, MIGRATIONS);
  resetMetadataCaches();
}

const { prepared, clear: clearStatements } = createStatementCache(getDb);
export { prepared };

export function resetMetadataCaches(): void {
  clearStatements();
  invalidateAllMemos();
}

interface TagJoin {
  table: string;
  column: string;
}

export const CONNECTION_TAGS: TagJoin = { table: "connection_tags", column: "connection_id" };
export const DASHBOARD_TAGS: TagJoin = { table: "dashboard_tags", column: "dashboard_id" };
export const TEAM_TAGS: TagJoin = { table: "team_tags", column: "team_id" };

export function tagsColumn(join: TagJoin, alias: string): string {
  return `(SELECT json_group_array(name) FROM (
      SELECT name FROM tags
       WHERE id IN (SELECT tag_id FROM ${join.table} WHERE ${join.column} = ${alias}.id)
       ORDER BY name
    )) AS tags`;
}

export function tagFilterClause(join: TagJoin, alias: string): string {
  return `EXISTS (SELECT 1 FROM ${join.table}
            WHERE ${join.column} = ${alias}.id
              AND tag_id IN (SELECT id FROM tags WHERE name = ?))`;
}

export function setTags(join: TagJoin, entityId: string, names: string[]): void {
  prepared(`DELETE FROM ${join.table} WHERE ${join.column} = ?`).run(entityId);
  for (const raw of names) {
    const name = raw.trim();
    if (!name) continue;
    prepared("INSERT OR IGNORE INTO tags (name) VALUES (?)").run(name);
    const row = prepared("SELECT id FROM tags WHERE name = ?").get(name) as { id: number } | undefined;
    if (!row) continue;
    prepared(`INSERT OR IGNORE INTO ${join.table} (${join.column}, tag_id) VALUES (?, ?)`).run(entityId, row.id);
  }
}

export function listTagsInUse(join: TagJoin): string[] {
  const rows = prepared(`SELECT name FROM tags WHERE id IN (SELECT tag_id FROM ${join.table}) ORDER BY name`).all() as {
    name: string;
  }[];
  return rows.map((r) => r.name);
}

const tagNameById = memo<Map<number, string>>(() => {
  const rows = prepared("SELECT id, name FROM tags").all() as { id: number; name: string }[];
  return new Map(rows.map((r) => [r.id, r.name]));
});

function tagNamesForIds(tagIds: number[] | null): string[] {
  if (!tagIds) return [];
  const byId = tagNameById();
  return tagIds.map((id) => byId.get(id)).filter((name): name is string => !!name);
}

function resolveTagIds(names: string[]): number[] {
  const ids: number[] = [];
  for (const raw of names) {
    const name = raw.trim();
    if (!name) continue;
    prepared("INSERT OR IGNORE INTO tags (name) VALUES (?)").run(name);
    const row = prepared("SELECT id FROM tags WHERE name = ?").get(name) as { id: number } | undefined;
    if (row) ids.push(row.id);
  }
  tagNameById.invalidate();
  return ids;
}

export const TAG_SUGGESTION_LIMIT = 20;

export function searchTags(q = "", limit = TAG_SUGGESTION_LIMIT): string[] {
  const term = q.trim();
  const rows = (
    term
      ? prepared("SELECT name FROM tags WHERE name LIKE ? ESCAPE '\\' ORDER BY name LIMIT ?").all(
          `${likeEscape(term)}%`,
          limit,
        )
      : prepared("SELECT name FROM tags ORDER BY name LIMIT ?").all(limit)
  ) as { name: string }[];
  return rows.map((r) => r.name);
}

export function pruneOrphanTags(): number {
  const res = prepared(
    `DELETE FROM tags WHERE id NOT IN (
       SELECT tag_id FROM connection_tags
       UNION SELECT tag_id FROM dashboard_tags
       UNION SELECT tag_id FROM team_tags
     )`,
  ).run();
  return Number(res.changes);
}

function safeDecrypt<T extends string | null | undefined>(value: T, fallback: T): T | string {
  try {
    return decrypt(value);
  } catch {
    return fallback;
  }
}

function rowToConnection(r: Record<string, unknown>): ConnectionConfig {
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

const allConnections = memo<ConnectionConfig[]>(() =>
  prepared(`SELECT c.*, ${tagsColumn(CONNECTION_TAGS, "c")} FROM connections c ORDER BY c.created_at`)
    .all()
    .map((r) => rowToConnection(r as Record<string, unknown>)),
);

const connectionsByKey = memo<Map<string, ConnectionConfig>>(() => {
  const byKey = new Map<string, ConnectionConfig>();
  for (const c of allConnections()) byKey.set(c.name.toLowerCase(), c);
  for (const c of allConnections()) byKey.set(c.name, c);
  for (const c of allConnections()) byKey.set(c.id, c);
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

function rowToPicker(r: Record<string, unknown>): ConnectionPickerRow {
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

export function listConnectionOptions(opts: ConnectionOptionQuery): {
  rows: ConnectionPickerRow[];
  total: number;
} {
  const term = opts.q?.trim();
  const tags = opts.tags?.filter(Boolean) ?? [];
  const clauses = ["c.disabled = 0"];
  const params: string[] = [];

  if (term) {
    clauses.push("(c.name LIKE ? ESCAPE '\\' OR c.label LIKE ? ESCAPE '\\' OR c.database LIKE ? ESCAPE '\\')");
    params.push(`%${likeEscape(term)}%`, `%${likeEscape(term)}%`, `%${likeEscape(term)}%`);
  }

  for (const tag of tags) {
    clauses.push(tagFilterClause(CONNECTION_TAGS, "c"));
    params.push(tag);
  }
  if (opts.readable !== "all") {
    if (opts.readable.size === 0) return { rows: [], total: 0 };
    clauses.push("c.id IN (SELECT value FROM json_each(?))");
    params.push(JSON.stringify([...opts.readable]));
  }

  const where = `WHERE ${clauses.join(" AND ")}`;
  const total = (prepared(`SELECT COUNT(*) AS n FROM connections c ${where}`).get(...params) as { n: number }).n;
  const rows = (
    prepared(`SELECT ${PICKER_COLUMNS} FROM connections c ${where} ORDER BY c.created_at LIMIT ?`).all(
      ...params,
      opts.limit,
    ) as Record<string, unknown>[]
  ).map(rowToPicker);
  return { rows, total };
}

export function getConnectionOption(idOrName: string): ConnectionPickerRow | null {
  const byId = prepared(`SELECT ${PICKER_COLUMNS} FROM connections c WHERE c.id = ? AND c.disabled = 0`).get(
    idOrName,
  ) as Record<string, unknown> | undefined;
  if (byId) return rowToPicker(byId);
  const byName = prepared(`SELECT ${PICKER_COLUMNS} FROM connections c WHERE c.name = ? AND c.disabled = 0`).get(
    idOrName,
  ) as Record<string, unknown> | undefined;
  return byName ? rowToPicker(byName) : null;
}

export function listConnections(names?: string[]): ConnectionConfig[] {
  const all = allConnections();
  if (names && names.length > 0) {
    const wanted = new Set(names);
    const wantedLower = new Set(names.map((n) => n.toLowerCase()));
    return all.filter((c) => wanted.has(c.name) || wanted.has(c.id) || wantedLower.has(c.name.toLowerCase()));
  }
  return all;
}

export function getConnection(idOrName: string): ConnectionConfig | null {
  return connectionsByKey().get(idOrName) ?? null;
}

export function listConnectionTags(): string[] {
  return listTagsInUse(CONNECTION_TAGS);
}

export function listConnectionsByTags(tags: string[]): ConnectionConfig[] {
  if (tags.length === 0) return allConnections();
  const where = tags.map(() => tagFilterClause(CONNECTION_TAGS, "c")).join(" AND ");
  const rows = prepared(
    `SELECT c.*, ${tagsColumn(CONNECTION_TAGS, "c")} FROM connections c WHERE ${where} ORDER BY c.created_at`,
  ).all(...tags) as Record<string, unknown>[];
  return rows.map(rowToConnection);
}

export function addConnection(input: ConnectionInput): ConnectionConfig {
  const id = v7();
  prepared(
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
    encrypt(input.readPassword),
    input.writeUser,
    encrypt(input.writePassword),
    input.ssl ? 1 : 0,
    input.allowedSchemas ? JSON.stringify(input.allowedSchemas) : null,
    input.options || null,
    input.disabled ? 1 : 0,
    input.readOnly ? 1 : 0,
    input.description || null,
  );
  setTags(CONNECTION_TAGS, id, input.tags ?? []);
  invalidateConnections();
  return getConnection(id)!;
}

function rawConnectionLabel(id: string): string | null {
  const r = prepared("SELECT label FROM connections WHERE id = ?").get(id) as { label: string | null } | undefined;
  return r?.label ?? null;
}

export function updateConnection(id: string, input: ConnectionPatch): ConnectionConfig | null {
  const existing = getConnection(id);
  if (!existing) return null;
  const provided = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
  const merged = { ...existing, ...provided };
  const rawLabel: string | null = input.label !== undefined ? input.label || null : rawConnectionLabel(id);
  prepared(
    `UPDATE connections SET name=?, label=?, engine=?, host=?, port=?, database=?, read_user=?, read_password=?, write_user=?, write_password=?, ssl=?, allowed_schemas=?, options=?, disabled=?, read_only=?, description=? WHERE id=?`,
  ).run(
    merged.name,
    rawLabel,
    merged.engine,
    merged.host,
    merged.port,
    merged.database,
    merged.readUser,
    encrypt(merged.readPassword),
    merged.writeUser,
    encrypt(merged.writePassword),
    merged.ssl ? 1 : 0,
    merged.allowedSchemas ? JSON.stringify(merged.allowedSchemas) : null,
    merged.options || null,
    merged.disabled ? 1 : 0,
    merged.readOnly ? 1 : 0,
    merged.description || null,
    id,
  );
  if (provided.tags !== undefined) setTags(CONNECTION_TAGS, id, merged.tags);
  invalidateConnections();
  return getConnection(id);
}

export function deleteConnection(id: string): void {
  prepared("DELETE FROM team_connections WHERE connection_id = ?").run(id);
  prepared("DELETE FROM connections WHERE id = ?").run(id);
  invalidateConnections();
}

function mapVirtualFkRow(r: Record<string, unknown>): VirtualFk {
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

export function listVirtualFks(): VirtualFk[] {
  const rows = prepared("SELECT * FROM virtual_fks").all() as Record<string, unknown>[];
  return rows.map(mapVirtualFkRow);
}

export function getVirtualFk(id: string): VirtualFk | null {
  const row = prepared("SELECT * FROM virtual_fks WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  return row ? mapVirtualFkRow(row) : null;
}

export function listVirtualFksForConnection(connectionId: string): VirtualFk[] {
  const rows = prepared("SELECT * FROM virtual_fks WHERE from_connection = ? OR to_connection = ?").all(
    connectionId,
    connectionId,
  ) as Record<string, unknown>[];
  return rows.map(mapVirtualFkRow);
}

export function addVirtualFk(fk: Omit<VirtualFk, "id">): VirtualFk {
  const id = v7();
  prepared(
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

export function updateVirtualFk(id: string, fk: Omit<VirtualFk, "id">): VirtualFk {
  const res = prepared(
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

export function deleteVirtualFk(id: string): void {
  prepared("DELETE FROM virtual_fks WHERE id = ?").run(id);
}

function parseJsonColumn<T>(raw: unknown): T | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function getTableOverride(connectionId: string, schema: string, table: string): TableOverride | null {
  const r = prepared("SELECT * FROM table_overrides WHERE connection_id=? AND schema_name=? AND table_name=?").get(
    connectionId,
    schema,
    table,
  ) as Record<string, unknown> | undefined;
  if (!r) return null;
  return {
    connectionId,
    schema,
    table,
    hidden: !!r.hidden,
    displayColumn: (r.display_column as string) || null,
    label: (r.label as string) || null,
    note: (r.note as string) || null,
    primaryKey: parseJsonColumn<string[]>(r.primary_key),
    searchable: !!r.searchable,
    defaultSort: (r.default_sort as string) || null,
    defaultSortDir: (r.default_sort_dir as "asc" | "desc") || null,
    tags: tagNamesForIds(parseJsonColumn<number[]>(r.tag_ids)),
  };
}

function mapTableOverrideRow(r: Record<string, unknown>): TableOverride {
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
    tags: tagNamesForIds(parseJsonColumn<number[]>(r.tag_ids)),
  };
}

export function listTableOverrides(): TableOverride[] {
  const rows = prepared("SELECT * FROM table_overrides").all() as Record<string, unknown>[];
  return rows.map(mapTableOverrideRow);
}

export const listTableOverridesForConnection = memo((connectionId: string): TableOverride[] => {
  const rows = prepared("SELECT * FROM table_overrides WHERE connection_id = ?").all(connectionId) as Record<
    string,
    unknown
  >[];
  return rows.map(mapTableOverrideRow);
});

export function setTableOverride(o: TableOverride): void {
  const tagIds = resolveTagIds(o.tags ?? []);
  prepared(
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

function mapColumnOverrideRow(r: Record<string, unknown>): ColumnOverride {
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

export function listColumnOverrides(): ColumnOverride[] {
  const rows = prepared("SELECT * FROM column_overrides").all() as Record<string, unknown>[];
  return rows.map(mapColumnOverrideRow);
}

export const listColumnOverridesForConnection = memo((connectionId: string): ColumnOverride[] => {
  const rows = prepared("SELECT * FROM column_overrides WHERE connection_id = ?").all(connectionId) as Record<
    string,
    unknown
  >[];
  return rows.map(mapColumnOverrideRow);
});

export function getColumnOverrides(connectionId: string, schema: string, table: string): ColumnOverride[] {
  return listColumnOverridesForConnection(connectionId).filter((o) => o.schema === schema && o.table === table);
}

export function getColumnOverrideById(id: string): ColumnOverride | undefined {
  const row = prepared("SELECT * FROM column_overrides WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  return row ? mapColumnOverrideRow(row) : undefined;
}

export function setColumnOverride(o: ColumnOverride): void {
  prepared(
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
  listColumnOverridesForConnection.invalidate(o.connectionId);
}

export function deleteColumnOverride(ids: string[]): void {
  if (ids.length === 0) return;
  const connectionIds = new Set(ids.flatMap((id) => getColumnOverrideById(id)?.connectionId ?? []));
  const placeholders = ids.map(() => "?").join(", ");
  prepared(`DELETE FROM column_overrides WHERE id IN (${placeholders})`).run(...ids);
  for (const connectionId of connectionIds) listColumnOverridesForConnection.invalidate(connectionId);
}

export function getUserColumnPrefs(
  userId: string,
  connectionId: string,
  schema: string,
  table: string,
): Record<string, boolean> {
  const rows = prepared(
    `SELECT column_name, hidden FROM user_column_prefs
       WHERE user_id=? AND connection_id=? AND schema_name=? AND table_name=?`,
  ).all(userId, connectionId, schema, table) as Record<string, unknown>[];
  const out: Record<string, boolean> = {};
  for (const r of rows) out[r.column_name as string] = !!r.hidden;
  return out;
}

export function setUserColumnPref(
  userId: string,
  connectionId: string,
  schema: string,
  table: string,
  column: string,
  hidden: boolean,
): void {
  prepared(
    `INSERT INTO user_column_prefs (user_id, connection_id, schema_name, table_name, column_name, hidden)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, connection_id, schema_name, table_name, column_name)
       DO UPDATE SET hidden=excluded.hidden`,
  ).run(userId, connectionId, schema, table, column, hidden ? 1 : 0);
}

export function setUserColumnPrefs(
  userId: string,
  connectionId: string,
  schema: string,
  table: string,
  columns: { column: string; hidden: boolean }[],
): void {
  const db = getDb();
  db.exec("BEGIN");
  try {
    const stmt = db.prepare(
      `INSERT INTO user_column_prefs (user_id, connection_id, schema_name, table_name, column_name, hidden)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, connection_id, schema_name, table_name, column_name)
         DO UPDATE SET hidden=excluded.hidden`,
    );
    for (const c of columns) stmt.run(userId, connectionId, schema, table, c.column, c.hidden ? 1 : 0);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export function getUserTablePrefs(
  userId: string,
  connectionId: string,
  schema: string,
  table: string,
): Record<string, unknown> {
  const row = prepared(
    `SELECT prefs FROM user_table_prefs
       WHERE user_id=? AND connection_id=? AND schema_name=? AND table_name=?`,
  ).get(userId, connectionId, schema, table) as { prefs: string } | undefined;
  if (!row) return {};
  try {
    return JSON.parse(row.prefs);
  } catch {
    return {};
  }
}

export function setUserTablePref(
  userId: string,
  connectionId: string,
  schema: string,
  table: string,
  key: string,
  value: unknown,
): void {
  const current = getUserTablePrefs(userId, connectionId, schema, table);
  current[key] = value;
  prepared(
    `INSERT INTO user_table_prefs (user_id, connection_id, schema_name, table_name, prefs)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (user_id, connection_id, schema_name, table_name)
       DO UPDATE SET prefs=excluded.prefs`,
  ).run(userId, connectionId, schema, table, JSON.stringify(current));
}

export function getUserPref(userId: string, key: string): unknown {
  const row = prepared("SELECT value FROM user_prefs WHERE user_id=? AND key=?").get(userId, key) as
    { value: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.value);
  } catch {
    return null;
  }
}

export function setUserPref(userId: string, key: string, value: unknown): void {
  prepared(
    `INSERT INTO user_prefs (user_id, key, value)
       VALUES (?, ?, ?)
       ON CONFLICT (user_id, key)
       DO UPDATE SET value=excluded.value`,
  ).run(userId, key, JSON.stringify(value));
}

export function getUserConnPref(userId: string, connectionId: string, key: string): unknown {
  const row = prepared("SELECT value FROM user_conn_prefs WHERE user_id=? AND connection_id=? AND key=?").get(
    userId,
    connectionId,
    key,
  ) as { value: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.value);
  } catch {
    return null;
  }
}

export function setUserConnPref(userId: string, connectionId: string, key: string, value: unknown): void {
  prepared(
    `INSERT INTO user_conn_prefs (user_id, connection_id, key, value)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (user_id, connection_id, key)
       DO UPDATE SET value=excluded.value`,
  ).run(userId, connectionId, key, JSON.stringify(value));
}

function rowToComment(r: Record<string, unknown>): RecordComment {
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

export function listRecordComments(
  connectionId: string,
  schema: string,
  table: string,
  pkKey: string,
): RecordComment[] {
  const rows = prepared(
    `SELECT * FROM record_comments
       WHERE connection_id=? AND schema_name=? AND table_name=? AND pk_key=?
       ORDER BY created_at`,
  ).all(connectionId, schema, table, pkKey) as Record<string, unknown>[];
  return rows.map(rowToComment);
}

export function addRecordComment(c: Omit<RecordComment, "id" | "createdAt">): RecordComment {
  const id = v7();
  prepared(
    `INSERT INTO record_comments (id, author_id, author_name, connection_id, schema_name, table_name, pk_key, body)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, c.authorId, c.authorName, c.connectionId, c.schema, c.table, c.pkKey, c.body);
  return prepared("SELECT * FROM record_comments WHERE id=?").get(id) as unknown as RecordComment;
}

export function getRecordComment(id: string): RecordComment | null {
  const r = prepared("SELECT * FROM record_comments WHERE id=?").get(id) as Record<string, unknown> | undefined;
  return r ? rowToComment(r) : null;
}

export function deleteRecordComment(id: string): void {
  prepared("DELETE FROM record_comments WHERE id=?").run(id);
}

function rowToSavedView(r: Record<string, unknown>): SavedView {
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

export function listSavedViews(userId: string, connectionId: string, schema: string, table: string): SavedView[] {
  const rows = prepared(
    `SELECT * FROM saved_views
       WHERE connection_id=? AND schema_name=? AND table_name=?
         AND (shared=1 OR owner_id=?)
       ORDER BY name`,
  ).all(connectionId, schema, table, userId) as Record<string, unknown>[];
  return rows.map(rowToSavedView);
}

export function addSavedView(v: Omit<SavedView, "id" | "createdAt">): SavedView {
  const id = v7();
  prepared(
    `INSERT INTO saved_views (id, owner_id, shared, connection_id, schema_name, table_name, name, config)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, v.ownerId, v.shared ? 1 : 0, v.connectionId, v.schema, v.table, v.name, JSON.stringify(v.config));
  return rowToSavedView(prepared("SELECT * FROM saved_views WHERE id=?").get(id) as Record<string, unknown>);
}

export function patchSavedViewConfig(id: string, patch: Partial<SavedView["config"]>): SavedView | null {
  const row = prepared("SELECT config FROM saved_views WHERE id=?").get(id) as { config: string } | undefined;
  if (!row) return null;
  const merged = { ...JSON.parse(row.config || "{}"), ...patch };
  prepared("UPDATE saved_views SET config=? WHERE id=?").run(JSON.stringify(merged), id);
  return rowToSavedView(prepared("SELECT * FROM saved_views WHERE id=?").get(id) as Record<string, unknown>);
}

export function getSavedView(id: string): SavedView | null {
  const row = prepared("SELECT * FROM saved_views WHERE id=?").get(id) as Record<string, unknown> | undefined;
  return row ? rowToSavedView(row) : null;
}

export function getSavedViewOwner(id: string): string | null {
  const r = prepared("SELECT owner_id FROM saved_views WHERE id=?").get(id) as { owner_id?: string } | undefined;
  return r?.owner_id ?? null;
}

export function deleteSavedView(id: string): void {
  prepared("DELETE FROM saved_views WHERE id=?").run(id);
}

function rowToPanel(r: Record<string, unknown>): Panel {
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

function rowToDashboard(r: Record<string, unknown>, panels: Panel[], teamIds: string[]): Dashboard {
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

function panelsByDashboard(ids: string[]): Map<string, Panel[]> {
  if (ids.length === 0) return new Map();
  const placeholders = ids.map(() => "?").join(",");
  const rows = prepared(`SELECT * FROM panels WHERE dashboard_id IN (${placeholders})`).all(...ids) as Record<
    string,
    unknown
  >[];
  return Map.groupBy(rows.map(rowToPanel), (p) => p.dashboardId);
}

function dashboardTeamsByDashboard(ids: string[]): Map<string, string[]> {
  if (ids.length === 0) return new Map();
  const placeholders = ids.map(() => "?").join(",");
  const rows = prepared(
    `SELECT dashboard_id, team_id FROM dashboard_teams WHERE dashboard_id IN (${placeholders})`,
  ).all(...ids) as { dashboard_id: string; team_id: string }[];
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

const HAS_READABLE_PANEL = `(
  d.owner_id = ?
  OR NOT EXISTS (SELECT 1 FROM panels p WHERE p.dashboard_id = d.id)
  OR EXISTS (
    SELECT 1 FROM panels p
     WHERE p.dashboard_id = d.id
       AND NOT EXISTS (
         SELECT 1 FROM json_each(p.chart_spec, '$.query.connections') jc
          WHERE NOT EXISTS (
            SELECT 1 FROM connections c
              JOIN team_connections tc ON tc.connection_id = c.id
              JOIN team_members tm ON tm.team_id = tc.team_id
             WHERE (c.name = jc.value OR c.id = jc.value) AND tm.user_id = ?
          )
       )
  )
)`;

export function listDashboards(opts: ListDashboardsOptions): DashboardPage {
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

  const total = (prepared(`SELECT COUNT(*) AS n FROM dashboards d ${whereSql}`).get(...params) as { n: number }).n;
  const rows = prepared(
    `SELECT d.*, ${tagsColumn(DASHBOARD_TAGS, "d")} FROM dashboards d ${whereSql} ORDER BY d.created_at DESC LIMIT ? OFFSET ?`,
  ).all(...params, limit, offset) as Record<string, unknown>[];

  const ids = rows.map((r) => r.id as string);
  const panels = panelsByDashboard(ids);
  const teams = dashboardTeamsByDashboard(ids);
  return {
    rows: rows.map((r) => rowToDashboard(r, panels.get(r.id as string) ?? [], teams.get(r.id as string) ?? [])),
    total,
  };
}

export function getDashboard(id: string): Dashboard | null {
  const r = prepared(`SELECT d.*, ${tagsColumn(DASHBOARD_TAGS, "d")} FROM dashboards d WHERE d.id = ?`).get(id) as
    Record<string, unknown> | undefined;
  if (!r) return null;
  return rowToDashboard(r, panelsByDashboard([id]).get(id) ?? [], dashboardTeamsByDashboard([id]).get(id) ?? []);
}

export function getDashboardOwner(id: string): string | null {
  const r = prepared("SELECT owner_id FROM dashboards WHERE id = ?").get(id) as { owner_id?: string } | undefined;
  return r?.owner_id ?? null;
}

export function listDashboardTags(): string[] {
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

export function addDashboard(input: AddDashboardInput): Dashboard {
  const id = v7();
  prepared(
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
  setTags(DASHBOARD_TAGS, id, input.tags ?? []);
  for (const teamId of input.teamIds ?? []) {
    prepared("INSERT INTO dashboard_teams (dashboard_id, team_id) VALUES (?, ?)").run(id, teamId);
  }
  return getDashboard(id)!;
}

export type UpdateDashboardFields = DashboardPatch;

export function updateDashboard(id: string, fields: UpdateDashboardFields): void {
  const existing = getDashboard(id);
  if (!existing) return;
  prepared(
    "UPDATE dashboards SET name = ?, refresh_seconds = ?, variables = ?, shared = ?, options = ? WHERE id = ?",
  ).run(
    fields.name ?? existing.name,
    fields.refreshSeconds === undefined ? existing.refreshSeconds : fields.refreshSeconds,
    JSON.stringify(fields.variables ?? existing.variables),
    (fields.shared ?? existing.shared) ? 1 : 0,
    JSON.stringify({ ...existing.options, ...fields.options }),
    id,
  );
  if (fields.tags !== undefined) setTags(DASHBOARD_TAGS, id, fields.tags);
  if (fields.teamIds !== undefined) {
    prepared("DELETE FROM dashboard_teams WHERE dashboard_id = ?").run(id);
    for (const teamId of fields.teamIds) {
      prepared("INSERT INTO dashboard_teams (dashboard_id, team_id) VALUES (?, ?)").run(id, teamId);
    }
  }
}

export function countOwnedResources(userId: string): { dashboards: number; savedViews: number } {
  const dashboards = (prepared("SELECT count(*) AS n FROM dashboards WHERE owner_id = ?").get(userId) as { n: number })
    .n;
  const savedViews = (prepared("SELECT count(*) AS n FROM saved_views WHERE owner_id = ?").get(userId) as { n: number })
    .n;
  return { dashboards, savedViews };
}

export function deleteDashboard(id: string): void {
  prepared("DELETE FROM panels WHERE dashboard_id = ?").run(id);
  prepared("DELETE FROM dashboard_pins WHERE dashboard_id = ?").run(id);
  prepared("DELETE FROM dashboard_teams WHERE dashboard_id = ?").run(id);
  prepared("DELETE FROM dashboard_versions WHERE dashboard_id = ?").run(id);
  prepared("DELETE FROM dashboards WHERE id = ?").run(id);
}

export function listPinnedDashboardIds(userId: string): Set<string> {
  const rows = prepared("SELECT dashboard_id FROM dashboard_pins WHERE user_id = ?").all(userId) as {
    dashboard_id: string;
  }[];
  return new Set(rows.map((r) => r.dashboard_id));
}

export function setDashboardPinned(userId: string, dashboardId: string, pinned: boolean): void {
  if (pinned) {
    prepared("INSERT OR IGNORE INTO dashboard_pins (user_id, dashboard_id) VALUES (?, ?)").run(userId, dashboardId);
  } else {
    prepared("DELETE FROM dashboard_pins WHERE user_id = ? AND dashboard_id = ?").run(userId, dashboardId);
  }
}

export function addPanel(id: string, dashboardId: string, spec: BlockSpec, pos?: PanelPosition): Panel {
  const p = pos ?? { x: 0, y: 0, w: 6, h: 8 };
  prepared("INSERT INTO panels (id, dashboard_id, chart_spec, x, y, w, h) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
    id,
    dashboardId,
    JSON.stringify(spec),
    p.x,
    p.y,
    p.w,
    p.h,
  );
  return { id, dashboardId, spec, ...p };
}

export function getPanelDashboardId(id: string): string | null {
  const r = prepared("SELECT dashboard_id FROM panels WHERE id = ?").get(id) as { dashboard_id?: string } | undefined;
  return r?.dashboard_id ?? null;
}

export interface UpdatePanelFields {
  spec: BlockSpec | undefined;
  x: number | undefined;
  y: number | undefined;
  w: number | undefined;
  h: number | undefined;
}

export function updatePanel(id: string, fields: UpdatePanelFields): void {
  const r = prepared("SELECT * FROM panels WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!r) return;
  const cur = rowToPanel(r);
  prepared("UPDATE panels SET chart_spec=?, x=?, y=?, w=?, h=? WHERE id=?").run(
    JSON.stringify(fields.spec ?? cur.spec),
    fields.x ?? cur.x,
    fields.y ?? cur.y,
    fields.w ?? cur.w,
    fields.h ?? cur.h,
    id,
  );
}

export function deletePanel(id: string): void {
  prepared("DELETE FROM panels WHERE id = ?").run(id);
}

export function updatePanelLayout(dashboardId: string, items: PanelLayoutItem[]): void {
  const db = getDb();
  db.exec("BEGIN");
  try {
    const stmt = db.prepare("UPDATE panels SET x=?, y=?, w=?, h=? WHERE id=? AND dashboard_id=?");
    for (const it of items) stmt.run(it.x, it.y, it.w, it.h, it.id, dashboardId);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

const DASHBOARD_VERSION_CAP = 100;

export interface DashboardVersionRow {
  id: number;
  dashboardId: string;
  createdAt: string;
  createdBy: string | null;
  snapshot: DashboardExport;
}

function rowToDashboardVersion(r: Record<string, unknown>): DashboardVersionRow {
  return {
    id: r.id as number,
    dashboardId: r.dashboard_id as string,
    createdAt: r.created_at as string,
    createdBy: (r.created_by as string) || null,
    snapshot: JSON.parse(r.snapshot as string) as DashboardExport,
  };
}

export function addDashboardVersion(dashboardId: string, createdBy: string | null, snapshot: DashboardExport): void {
  prepared("INSERT INTO dashboard_versions (dashboard_id, created_by, snapshot) VALUES (?, ?, ?)").run(
    dashboardId,
    createdBy,
    JSON.stringify(snapshot),
  );
  const maxId = (
    prepared("SELECT MAX(id) AS m FROM dashboard_versions WHERE dashboard_id = ?").get(dashboardId) as {
      m: number | null;
    }
  ).m;
  if (maxId !== null) {
    prepared("DELETE FROM dashboard_versions WHERE dashboard_id = ? AND id <= ?").run(
      dashboardId,
      maxId - DASHBOARD_VERSION_CAP,
    );
  }
}

export function listDashboardVersions(dashboardId: string): DashboardVersionRow[] {
  const rows = prepared("SELECT * FROM dashboard_versions WHERE dashboard_id = ? ORDER BY id DESC").all(
    dashboardId,
  ) as Record<string, unknown>[];
  return rows.map(rowToDashboardVersion);
}

export function getDashboardVersion(dashboardId: string, versionId: number): DashboardVersionRow | null {
  const r = prepared("SELECT * FROM dashboard_versions WHERE dashboard_id = ? AND id = ?").get(
    dashboardId,
    versionId,
  ) as Record<string, unknown> | undefined;
  return r ? rowToDashboardVersion(r) : null;
}

export function restoreDashboardVersion(dashboardId: string, versionId: number): boolean {
  const version = getDashboardVersion(dashboardId, versionId);
  if (!version) return false;
  const { snapshot } = version;
  const db = getDb();
  db.exec("BEGIN");
  try {
    db.prepare("UPDATE dashboards SET name=?, refresh_seconds=?, variables=? WHERE id=?").run(
      snapshot.name,
      snapshot.refreshSeconds,
      JSON.stringify(snapshot.variables),
      dashboardId,
    );
    db.prepare("DELETE FROM panels WHERE dashboard_id=?").run(dashboardId);
    const insertPanel = db.prepare(
      "INSERT INTO panels (id, dashboard_id, chart_spec, x, y, w, h) VALUES (?, ?, ?, ?, ?, ?, ?)",
    );
    for (const p of snapshot.panels) {
      insertPanel.run(v7(), dashboardId, JSON.stringify(p.spec), p.x, p.y, p.w, p.h);
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return true;
}

export interface RecordHistoryInput {
  connectionId: string;
  schema: string;
  table: string;
  pk: Record<string, unknown>;
  action: HistoryAction;
  data: Record<string, unknown> | null;
  actor: string | undefined;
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

export function recordHistory(entry: RecordHistoryInput): void {
  if (HISTORY_MAX_REVISIONS_PER_ROW === 0) return;
  const pkJson = JSON.stringify(entry.pk);
  const nextRevision =
    (
      (
        prepared(
          `SELECT MAX(revision) AS m FROM histories WHERE connection_id = ? AND "schema" = ? AND "table" = ? AND pk = ?`,
        ).get(entry.connectionId, entry.schema, entry.table, pkJson) as { m: number | null }
      ).m ?? 0
    ) + 1;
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
  prepared(
    `DELETE FROM histories WHERE connection_id = ? AND "schema" = ? AND "table" = ? AND pk = ? AND revision <= ?`,
  ).run(entry.connectionId, entry.schema, entry.table, pkJson, nextRevision - HISTORY_MAX_REVISIONS_PER_ROW);
}

export function listTableHistory(connectionId: string, schema: string, table: string, limit = 500): HistoryRow[] {
  const rows = prepared(
    `SELECT * FROM histories WHERE connection_id = ? AND "schema" = ? AND "table" = ? ORDER BY id DESC LIMIT ?`,
  ).all(connectionId, schema, table, limit) as Record<string, unknown>[];
  return rows.map(rowToHistory);
}

export function getHistoryEntry(id: string): HistoryRow | null {
  const r = prepared("SELECT * FROM histories WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  return r ? rowToHistory(r) : null;
}

export function listRowRevisions(
  connectionId: string,
  schema: string,
  table: string,
  pk: Record<string, unknown>,
): HistoryRow[] {
  const rows = prepared(
    `SELECT * FROM histories WHERE connection_id = ? AND "schema" = ? AND "table" = ? AND pk = ? ORDER BY revision DESC`,
  ).all(connectionId, schema, table, JSON.stringify(pk)) as Record<string, unknown>[];
  return rows.map(rowToHistory);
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
  panels: PanelWithSpec[];
}

export function importDashboard(input: ImportDashboardInput): Dashboard {
  const id = v7();
  const db = getDb();
  db.exec("BEGIN");
  try {
    db.prepare(
      "INSERT INTO dashboards (id, name, refresh_seconds, owner_id, shared, options, variables) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(
      id,
      input.name,
      input.refreshSeconds ?? null,
      input.ownerId,
      input.shared === false ? 0 : 1,
      JSON.stringify(input.options ?? {}),
      JSON.stringify(input.variables),
    );
    setTags(DASHBOARD_TAGS, id, input.tags ?? []);
    for (const teamId of input.teamIds ?? []) {
      db.prepare("INSERT INTO dashboard_teams (dashboard_id, team_id) VALUES (?, ?)").run(id, teamId);
    }
    const insertPanel = db.prepare(
      "INSERT INTO panels (id, dashboard_id, chart_spec, x, y, w, h) VALUES (?, ?, ?, ?, ?, ?, ?)",
    );
    for (const p of input.panels) {
      insertPanel.run(v7(), id, JSON.stringify(p.spec), p.x, p.y, p.w, p.h);
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return getDashboard(id)!;
}

const SYSTEM_ACTOR = "system";

const AUDIT_INSERT =
  "INSERT INTO audit_log (actor, action, sql, connections, row_count, duration_ms, error) VALUES (?, ?, ?, ?, ?, ?, ?)";

type AuditInsertRow = [
  actor: string,
  action: string,
  sql: string | null,
  connections: string | null,
  rowCount: number | null,
  durationMs: number | null,
  error: string | null,
];

const auditBatch = createBatcher<AuditInsertRow>({
  size: AUDIT_BATCH_SIZE,
  intervalMs: AUDIT_FLUSH_MS,
  flush: writeAuditRows,
});

function writeAuditRows(rows: AuditInsertRow[]): void {
  const db = getDb();
  const stmt = prepared(AUDIT_INSERT);
  db.exec("BEGIN");
  try {
    for (const row of rows) stmt.run(...row);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  maybePruneAudit(rows.length);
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
    entry.durationMs ?? null,
    entry.error ?? null,
  ]);
}

export function flushAudit(): void {
  auditBatch.flush();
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
  params: (string | number)[];
}

function buildAuditWhere(filters: AuditFilters): AuditWhere {
  const where: string[] = [];
  const params: (string | number)[] = [];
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
    params.push(`%"${escapeSqliteLike(filters.connection)}"%`);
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
      parts.push("a.actor IN (SELECT value FROM json_each(?))");
      params.push(JSON.stringify(actorIds));
    }
    if (connectionIds.length > 0) {
      parts.push(
        "EXISTS (SELECT 1 FROM json_each(a.connections) je WHERE je.value IN (SELECT value FROM json_each(?)))",
      );
      params.push(JSON.stringify(connectionIds));
    }
    where.push(parts.length > 0 ? `(${parts.join(" OR ")})` : "0 = 1");
  }
  return { clause: where.length > 0 ? `WHERE ${where.join(" AND ")}` : "", params };
}

export function listAudit(limit = 200, offset = 0, filters: AuditFilters = {}): AuditRow[] {
  flushAudit();
  const { clause, params } = buildAuditWhere(filters);
  return prepared(
    `SELECT a.*,
            u.email AS actor_email,
            (SELECT json_group_array(COALESCE(c.label, c.name, je.value))
               FROM json_each(a.connections) je
               LEFT JOIN connections c ON c.id = je.value) AS connection_names
     FROM audit_log a
     LEFT JOIN users u ON u.id = a.actor
     ${clause}
     ORDER BY a.id DESC LIMIT ? OFFSET ?`,
  ).all(...params, limit, offset) as unknown as AuditRow[];
}

function escapeSqliteLike(s: string): string {
  return s.replace(/[\\%_]/g, (m) => `\\${m}`);
}

const AUDIT_READ_ACTIONS = ["query", "query_cached", "federated_query"];

let writesSincePrune = 0;

function maybePruneAudit(writes: number): void {
  if (AUDIT_PRUNE_EVERY_N_WRITES <= 0) return;
  writesSincePrune += writes;
  if (writesSincePrune < AUDIT_PRUNE_EVERY_N_WRITES) return;
  writesSincePrune = 0;
  try {
    pruneAudit();
  } catch {}
}

function cutoff(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().replace("T", " ").slice(0, 19);
}

export function pruneAudit(): number {
  flushAudit();
  const before = countAudit();
  if (before === 0) return 0;
  const reads = AUDIT_READ_ACTIONS.map(() => "?").join(", ");

  let removed = 0;
  if (AUDIT_READ_RETENTION_DAYS > 0) {
    removed += prepared(`DELETE FROM audit_log WHERE created_at < ? AND error IS NULL AND action IN (${reads})`).run(
      cutoff(AUDIT_READ_RETENTION_DAYS),
      ...AUDIT_READ_ACTIONS,
    ).changes as number;
  }
  if (AUDIT_WRITE_RETENTION_DAYS > 0) {
    removed += prepared(
      `DELETE FROM audit_log WHERE created_at < ? AND (error IS NOT NULL OR action NOT IN (${reads}))`,
    ).run(cutoff(AUDIT_WRITE_RETENTION_DAYS), ...AUDIT_READ_ACTIONS).changes as number;
  }

  if (AUDIT_MAX_ROWS > 0) {
    const remaining = before - removed;
    if (remaining > AUDIT_MAX_ROWS) {
      const maxId = (prepared("SELECT MAX(id) AS m FROM audit_log").get() as { m: number | null }).m;
      if (maxId !== null) {
        removed += prepared("DELETE FROM audit_log WHERE id <= ?").run(maxId - AUDIT_MAX_ROWS).changes as number;
      }
    }
  }

  if (removed > 0 && removed / before >= AUDIT_VACUUM_THRESHOLD) {
    getDb().exec("VACUUM");
  }
  return removed;
}

export function countAudit(filters: AuditFilters = {}): number {
  flushAudit();
  const { clause, params } = buildAuditWhere(filters);
  return (prepared(`SELECT COUNT(*) AS n FROM audit_log a ${clause}`).get(...params) as { n: number }).n;
}

export type ExportJobStatus = "queued" | "running" | "done" | "error" | "cancelled";

export interface ExportJobRow {
  id: string;
  connectionId: string;
  schema: string | undefined;
  table: string;
  format: "csv" | "json";
  rowLimit: number;
  columns: string[];
  labelColumns: string[];
  filters: FilterCondition[] | undefined;
  combinator: Combinator | undefined;
  sort: string | undefined;
  sortDir: "asc" | "desc" | undefined;
  search: string | undefined;
  status: ExportJobStatus;
  rowCount: number | null;
  filePath: string | null;
  error: string | null;
  userId: string;
  createdAt: string;
  completedAt: string | null;
}

function rowToExportJob(r: Record<string, unknown>): ExportJobRow {
  return {
    id: r.id as string,
    connectionId: r.connection_id as string,
    schema: (r.schema as string | null) ?? undefined,
    table: r.table_name as string,
    format: r.format as "csv" | "json",
    rowLimit: r.row_limit as number,
    columns: JSON.parse(r.columns as string),
    labelColumns: JSON.parse(r.label_columns as string),
    filters: r.filters ? JSON.parse(r.filters as string) : undefined,
    combinator: (r.combinator as Combinator | null) ?? undefined,
    sort: (r.sort as string | null) ?? undefined,
    sortDir: (r.sort_dir as "asc" | "desc" | null) ?? undefined,
    search: (r.search as string | null) ?? undefined,
    status: r.status as ExportJobStatus,
    rowCount: (r.row_count as number | null) ?? null,
    filePath: (r.file_path as string | null) ?? null,
    error: (r.error as string | null) ?? null,
    userId: r.user_id as string,
    createdAt: r.created_at as string,
    completedAt: (r.completed_at as string | null) ?? null,
  };
}

export interface NewExportJob {
  connectionId: string;
  schema: string | undefined;
  table: string;
  format: "csv" | "json";
  rowLimit: number;
  columns: string[];
  labelColumns: string[];
  filters?: FilterCondition[];
  combinator?: Combinator;
  sort?: string;
  sortDir?: "asc" | "desc";
  search?: string;
  userId: string;
}

export function createExportJob(job: NewExportJob): ExportJobRow {
  const id = v7();
  prepared(
    `INSERT INTO export_jobs
      (id, connection_id, schema, table_name, format, row_limit, columns, label_columns,
       filters, combinator, sort, sort_dir, search, status, user_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?)`,
  ).run(
    id,
    job.connectionId,
    job.schema ?? null,
    job.table,
    job.format,
    job.rowLimit,
    JSON.stringify(job.columns),
    JSON.stringify(job.labelColumns),
    job.filters ? JSON.stringify(job.filters) : null,
    job.combinator ?? null,
    job.sort ?? null,
    job.sortDir ?? null,
    job.search ?? null,
    job.userId,
  );
  pruneExportJobs();
  return getExportJob(id)!;
}

export function updateExportJob(
  id: string,
  patch: Partial<Pick<ExportJobRow, "status" | "rowCount" | "filePath" | "error">> & { completed?: boolean },
): void {
  const fields: string[] = [];
  const values: (string | number | null)[] = [];
  if (patch.status !== undefined) {
    fields.push("status = ?");
    values.push(patch.status);
  }
  if (patch.rowCount !== undefined) {
    fields.push("row_count = ?");
    values.push(patch.rowCount);
  }
  if (patch.filePath !== undefined) {
    fields.push("file_path = ?");
    values.push(patch.filePath);
  }
  if (patch.error !== undefined) {
    fields.push("error = ?");
    values.push(patch.error);
  }
  if (patch.completed) {
    fields.push("completed_at = datetime('now')");
  }
  if (fields.length === 0) return;
  values.push(id);
  prepared(`UPDATE export_jobs SET ${fields.join(", ")} WHERE id = ?`).run(...values);
}

export function getExportJob(id: string): ExportJobRow | null {
  const r = prepared("SELECT * FROM export_jobs WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  return r ? rowToExportJob(r) : null;
}

export function listExportJobsForUser(userId: string, limit = 50): ExportJobRow[] {
  const rows = prepared("SELECT * FROM export_jobs WHERE user_id = ? ORDER BY created_at DESC LIMIT ?").all(
    userId,
    limit,
  ) as Record<string, unknown>[];
  return rows.map(rowToExportJob);
}

export function deleteExportJob(id: string): void {
  const job = getExportJob(id);
  if (!job) return;
  deleteExportJobFile(job.filePath);
  prepared("DELETE FROM export_jobs WHERE id = ?").run(id);
}

function deleteExportJobFile(filePath: string | null): void {
  if (!filePath) return;
  unlink(filePath).catch(() => {});
}

export function pruneExportJobs(): number {
  const finished = prepared(
    `SELECT id, file_path FROM export_jobs WHERE status IN ('done','error','cancelled') AND created_at < ?`,
  ).all(cutoffMinutes(EXPORT_JOB_TTL_MINUTES)) as { id: string; file_path: string | null }[];
  const stale = prepared(
    `SELECT id, file_path FROM export_jobs WHERE status IN ('queued','running') AND created_at < ?`,
  ).all(cutoffMinutes(EXPORT_JOB_STALE_MINUTES)) as { id: string; file_path: string | null }[];

  for (const row of [...finished, ...stale]) deleteExportJobFile(row.file_path);

  const ids = [...finished, ...stale].map((r) => r.id);
  if (ids.length === 0) return 0;
  const placeholders = ids.map(() => "?").join(", ");
  return prepared(`DELETE FROM export_jobs WHERE id IN (${placeholders})`).run(...ids).changes as number;
}

function cutoffMinutes(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString().replace("T", " ").slice(0, 19);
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

export function getConnectionCleanupStats(connectionIds?: string | string[], userId?: string): CleanupStats {
  const ids = Array.isArray(connectionIds) ? connectionIds : connectionIds ? [connectionIds] : [];
  const userWhere = userId ? "WHERE user_id = ?" : "";
  const userParams = userId ? [userId] : [];

  const userPrefsCount = (
    prepared(`SELECT COUNT(*) AS n FROM user_prefs ${userWhere}`).get(...userParams) as { n: number }
  ).n;
  const dashboardPinsCount = (
    prepared(`SELECT COUNT(*) AS n FROM dashboard_pins ${userWhere}`).get(...userParams) as { n: number }
  ).n;
  const orphanTagsCount = (
    prepared(
      `SELECT COUNT(*) AS n FROM tags WHERE id NOT IN (SELECT tag_id FROM connection_tags) AND id NOT IN (SELECT tag_id FROM dashboard_tags) AND id NOT IN (SELECT tag_id FROM team_tags)`,
    ).get() as { n: number }
  ).n;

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
    const conns = ids.map((id) => getConnection(id)).filter(Boolean) as ConnectionConfig[];
    for (const conn of conns) {
      if (conn.label && conn.label !== conn.name) hasLabel = true;
      if (conn.description) hasDescription = true;

      const ct = (
        prepared("SELECT COUNT(*) AS n FROM connection_tags WHERE connection_id = ?").get(conn.id) as { n: number }
      ).n;
      connectionTagsCount += ct;

      const tt = (
        prepared(
          "SELECT COUNT(*) AS n FROM table_overrides WHERE connection_id = ? AND tag_ids IS NOT NULL AND tag_ids != '[]'",
        ).get(conn.id) as { n: number }
      ).n;
      tableTagsCount += tt;

      const tO = (
        prepared("SELECT COUNT(*) AS n FROM table_overrides WHERE connection_id = ?").get(conn.id) as { n: number }
      ).n;
      tableOverridesCount += tO;

      const cO = (
        prepared("SELECT COUNT(*) AS n FROM column_overrides WHERE connection_id = ?").get(conn.id) as { n: number }
      ).n;
      columnOverridesCount += cO;

      const ucp = (
        prepared(
          `SELECT COUNT(*) AS n FROM user_conn_prefs WHERE connection_id = ? ${userId ? "AND user_id = ?" : ""}`,
        ).get(...[conn.id, ...(userId ? [userId] : [])]) as { n: number }
      ).n;
      userConnPrefsCount += ucp;

      const utp = (
        prepared(
          `SELECT COUNT(*) AS n FROM user_table_prefs WHERE connection_id = ? ${userId ? "AND user_id = ?" : ""}`,
        ).get(...[conn.id, ...(userId ? [userId] : [])]) as { n: number }
      ).n;
      userTablePrefsCount += utp;

      const ucolp = (
        prepared(
          `SELECT COUNT(*) AS n FROM user_column_prefs WHERE connection_id = ? ${userId ? "AND user_id = ?" : ""}`,
        ).get(...[conn.id, ...(userId ? [userId] : [])]) as { n: number }
      ).n;
      userColumnPrefsCount += ucolp;

      const vf = (
        prepared(
          "SELECT COUNT(*) AS n FROM virtual_fks WHERE from_connection = ? OR to_connection = ? OR from_connection = ? OR to_connection = ?",
        ).get(conn.id, conn.id, conn.name, conn.name) as { n: number }
      ).n;
      virtualFksCount += vf;

      const sv = (
        prepared(
          `SELECT COUNT(*) AS n FROM saved_views WHERE connection_id = ? ${userId ? "AND owner_id = ?" : ""}`,
        ).get(...[conn.id, ...(userId ? [userId] : [])]) as { n: number }
      ).n;
      savedViewsCount += sv;

      const rc = (
        prepared(
          `SELECT COUNT(*) AS n FROM record_comments WHERE connection_id = ? ${userId ? "AND author_id = ?" : ""}`,
        ).get(...[conn.id, ...(userId ? [userId] : [])]) as { n: number }
      ).n;
      commentsCount += rc;

      const tg = (
        prepared("SELECT COUNT(*) AS n FROM team_connections WHERE connection_id = ?").get(conn.id) as { n: number }
      ).n;
      teamGrantsCount += tg;
    }
  } else {
    userConnPrefsCount = (
      prepared(`SELECT COUNT(*) AS n FROM user_conn_prefs ${userWhere}`).get(...userParams) as { n: number }
    ).n;
    userTablePrefsCount = (
      prepared(`SELECT COUNT(*) AS n FROM user_table_prefs ${userWhere}`).get(...userParams) as { n: number }
    ).n;
    userColumnPrefsCount = (
      prepared(`SELECT COUNT(*) AS n FROM user_column_prefs ${userWhere}`).get(...userParams) as { n: number }
    ).n;
    savedViewsCount = (
      prepared(`SELECT COUNT(*) AS n FROM saved_views ${userWhere ? "WHERE owner_id = ?" : ""}`).get(...userParams) as {
        n: number;
      }
    ).n;
    commentsCount = (
      prepared(`SELECT COUNT(*) AS n FROM record_comments ${userWhere ? "WHERE author_id = ?" : ""}`).get(
        ...userParams,
      ) as { n: number }
    ).n;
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

export function cleanMetadata(opts: CleanupExecutionOptions): CleanupResult {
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

  return transaction(() => {
    const cleaned: CleanupResult["cleaned"] = {};
    let totalCount = 0;

    if (scope === "connection" && targetIds.length > 0) {
      const conns = targetIds.map((id) => getConnection(id)).filter(Boolean) as ConnectionConfig[];
      if (conns.length === 0) throw new Error("No valid connections found");

      for (const conn of conns) {
        if (labels) {
          let count = 0;
          if (conn.label || conn.description) {
            prepared("UPDATE connections SET label = NULL, description = NULL WHERE id = ?").run(conn.id);
            count += (conn.label ? 1 : 0) + (conn.description ? 1 : 0);
          }
          const t = prepared(
            "UPDATE table_overrides SET label = NULL, note = NULL WHERE connection_id = ? AND (label IS NOT NULL OR note IS NOT NULL)",
          ).run(conn.id);
          count += (t.changes as number) || 0;
          const c = prepared(
            "UPDATE column_overrides SET label = NULL, help = NULL WHERE connection_id = ? AND (label IS NOT NULL OR help IS NOT NULL)",
          ).run(conn.id);
          count += (c.changes as number) || 0;
          cleaned.labels = (cleaned.labels || 0) + count;
          totalCount += count;
        }

        if (tags) {
          let count = 0;
          const ct = prepared("DELETE FROM connection_tags WHERE connection_id = ?").run(conn.id);
          count += (ct.changes as number) || 0;
          const tt = prepared(
            "UPDATE table_overrides SET tag_ids = NULL WHERE connection_id = ? AND tag_ids IS NOT NULL",
          ).run(conn.id);
          count += (tt.changes as number) || 0;
          cleaned.tags = (cleaned.tags || 0) + count;
          totalCount += count;
        }

        if (preferences) {
          let count = 0;
          if (target === "currentUser" && userId) {
            const cp = prepared("DELETE FROM user_conn_prefs WHERE connection_id = ? AND user_id = ?").run(
              conn.id,
              userId,
            );
            const tp = prepared("DELETE FROM user_table_prefs WHERE connection_id = ? AND user_id = ?").run(
              conn.id,
              userId,
            );
            const colP = prepared("DELETE FROM user_column_prefs WHERE connection_id = ? AND user_id = ?").run(
              conn.id,
              userId,
            );
            count += ((cp.changes as number) || 0) + ((tp.changes as number) || 0) + ((colP.changes as number) || 0);
          } else {
            const cp = prepared("DELETE FROM user_conn_prefs WHERE connection_id = ?").run(conn.id);
            const tp = prepared("DELETE FROM user_table_prefs WHERE connection_id = ?").run(conn.id);
            const colP = prepared("DELETE FROM user_column_prefs WHERE connection_id = ?").run(conn.id);
            count += ((cp.changes as number) || 0) + ((tp.changes as number) || 0) + ((colP.changes as number) || 0);
          }
          cleaned.preferences = (cleaned.preferences || 0) + count;
          totalCount += count;
        }

        if (overrides) {
          const to = prepared("DELETE FROM table_overrides WHERE connection_id = ?").run(conn.id);
          const co = prepared("DELETE FROM column_overrides WHERE connection_id = ?").run(conn.id);
          const count = ((to.changes as number) || 0) + ((co.changes as number) || 0);
          cleaned.overrides = (cleaned.overrides || 0) + count;
          totalCount += count;
        }

        if (virtualFks) {
          const vf = prepared(
            "DELETE FROM virtual_fks WHERE from_connection = ? OR to_connection = ? OR from_connection = ? OR to_connection = ?",
          ).run(conn.id, conn.id, conn.name, conn.name);
          const count = (vf.changes as number) || 0;
          cleaned.virtualFks = (cleaned.virtualFks || 0) + count;
          totalCount += count;
        }

        if (savedViews) {
          const sv =
            target === "currentUser" && userId
              ? prepared("DELETE FROM saved_views WHERE connection_id = ? AND owner_id = ?").run(conn.id, userId)
              : prepared("DELETE FROM saved_views WHERE connection_id = ?").run(conn.id);
          const count = (sv.changes as number) || 0;
          cleaned.savedViews = (cleaned.savedViews || 0) + count;
          totalCount += count;
        }

        if (comments) {
          const rc =
            target === "currentUser" && userId
              ? prepared("DELETE FROM record_comments WHERE connection_id = ? AND author_id = ?").run(conn.id, userId)
              : prepared("DELETE FROM record_comments WHERE connection_id = ?").run(conn.id);
          const count = (rc.changes as number) || 0;
          cleaned.comments = (cleaned.comments || 0) + count;
          totalCount += count;
        }

        if (teamGrants) {
          const tg = prepared("DELETE FROM team_connections WHERE connection_id = ?").run(conn.id);
          const count = (tg.changes as number) || 0;
          cleaned.teamGrants = (cleaned.teamGrants || 0) + count;
          totalCount += count;
        }
      }

      if (tags) {
        pruneOrphanTags();
      }
    } else {
      // Global scope
      if (userPrefs) {
        let count = 0;
        if (target === "currentUser" && userId) {
          const up = prepared("DELETE FROM user_prefs WHERE user_id = ?").run(userId);
          const ucp = prepared("DELETE FROM user_conn_prefs WHERE user_id = ?").run(userId);
          const utp = prepared("DELETE FROM user_table_prefs WHERE user_id = ?").run(userId);
          const ucolp = prepared("DELETE FROM user_column_prefs WHERE user_id = ?").run(userId);
          count +=
            ((up.changes as number) || 0) +
            ((ucp.changes as number) || 0) +
            ((utp.changes as number) || 0) +
            ((ucolp.changes as number) || 0);
        } else {
          const up = prepared("DELETE FROM user_prefs").run();
          const ucp = prepared("DELETE FROM user_conn_prefs").run();
          const utp = prepared("DELETE FROM user_table_prefs").run();
          const ucolp = prepared("DELETE FROM user_column_prefs").run();
          count +=
            ((up.changes as number) || 0) +
            ((ucp.changes as number) || 0) +
            ((utp.changes as number) || 0) +
            ((ucolp.changes as number) || 0);
        }
        cleaned.userPrefs = count;
        totalCount += count;
      }

      if (dashboardPins) {
        const dp =
          target === "currentUser" && userId
            ? prepared("DELETE FROM dashboard_pins WHERE user_id = ?").run(userId)
            : prepared("DELETE FROM dashboard_pins").run();
        const count = (dp.changes as number) || 0;
        cleaned.dashboardPins = count;
        totalCount += count;
      }

      if (savedViews) {
        const sv =
          target === "currentUser" && userId
            ? prepared("DELETE FROM saved_views WHERE owner_id = ?").run(userId)
            : prepared("DELETE FROM saved_views").run();
        const count = (sv.changes as number) || 0;
        cleaned.savedViews = count;
        totalCount += count;
      }

      if (comments) {
        const rc =
          target === "currentUser" && userId
            ? prepared("DELETE FROM record_comments WHERE author_id = ?").run(userId)
            : prepared("DELETE FROM record_comments").run();
        const count = (rc.changes as number) || 0;
        cleaned.comments = count;
        totalCount += count;
      }

      if (orphanTags) {
        const count = pruneOrphanTags();
        cleaned.orphanTags = count;
        totalCount += count;
      }
    }

    invalidateConnections();
    invalidateAllMemos();

    return { cleaned, totalCount };
  });
}
