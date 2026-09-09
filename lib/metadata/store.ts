import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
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
  BlockSpec,
  DashboardOptions,
  AuditRow,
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
} from "@/config";
import { createBatcher } from "@/lib/batcher";
import { encrypt, decrypt } from "@/lib/crypto";
import { isDateOnly, dayStart, dayEnd } from "@/lib/day-bounds";
import { createStatementCache, memo, invalidateAllMemos } from "./cache";

const DB_PATH = process.env.LIZARD_METADATA_PATH || join(process.cwd(), "data", "lizard.sqlite");

let db: DatabaseSync | null = null;

function getDb(): DatabaseSync {
  if (db) return db;
  mkdirSync(dirname(DB_PATH), { recursive: true });
  db = new DatabaseSync(DB_PATH);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  return db;
}

// Shared SQLite handle so the auth layer writes to the same metadata file.
export function getMetaDb(): DatabaseSync {
  return getDb();
}

// Where a queued export job's temp output lives — alongside the metadata
// file itself (not hardcoded to "data/"), so a LIZARD_METADATA_PATH override
// (tests, an alternate data volume) relocates both consistently.
export function exportsDir(): string {
  const dir = join(dirname(DB_PATH), "exports");
  mkdirSync(dir, { recursive: true });
  return dir;
}

export function initMetadataDb(): void {
  const db = getDb();
  runMigrations(db, MIGRATIONS);
  resetMetadataCaches();
}

const { prepared, clear: clearStatements } = createStatementCache(getDb);
export { prepared };

// Drops every compiled statement and cached result set. Normal writes
// invalidate themselves; this is for tests and migrations.
export function resetMetadataCaches(): void {
  clearStatements();
  invalidateAllMemos();
}

// ---------- tags ----------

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

// ---------- connections ----------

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

// id → connection and name → connection in one map, so getConnection stays O(1)
// as the registry grows. Ids are inserted last so an id always wins a collision
// with someone else's name — the old `WHERE id = ? OR name = ?` left that to
// row order.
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
  // Freeform grouping labels, so the home page can show and filter by them.
  tags: string[];
  // The connection's own capability — no write credentials means the pools
  // refuse a write role outright. Callers pair it with the actor's permission
  // (auth/store's canWrite) to decide whether to offer write affordances.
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

// Escapes SQLite LIKE wildcards in user input so a name/database containing
// a literal % or _ doesn't act as one.
function likeEscape(s: string): string {
  return s.replace(/[\\%_]/g, "\\$&");
}

export interface ConnectionOptionQuery {
  q?: string;
  tags?: string[];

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
    // Bound as a single JSON array rather than N placeholders, so one grant
    // more or less doesn't mint a new prepared statement.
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

// One connection by id or name, for the pages that browse a specific one
// rather than list them. Takes either key for the same reason getConnection
// does, and resolves an id first so an id always wins a collision with
// someone else's name.
//
// This exists because a bounded list cannot answer "which connection is
// called X": the browse page and useTableMeta used to .find() their
// connection inside the full catalog, which worked only because that catalog
// was unbounded. Reading a page of 20 and searching it would resolve the
// first 20 connections and silently fail for every one after — a bug that
// only appears once a deployment outgrows the page size.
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

/** Every tag in use, sorted — the suggestion list for tag pickers. */
export function listConnectionTags(): string[] {
  return listTagsInUse(CONNECTION_TAGS);
}

/**
 * Connections carrying *every* one of `tags`. Narrowing, not widening: picking
 * a second tag should shrink the list, which is what someone clicking through a
 * fleet expects. An empty `tags` matches everything.
 *
 * One EXISTS per tag — the SQL shape varies only with how many tags are
 * selected, so the statement cache stays small however large the vocabulary
 * grows.
 */
export function listConnectionsByTags(tags: string[]): ConnectionConfig[] {
  if (tags.length === 0) return allConnections();
  const where = tags.map(() => tagFilterClause(CONNECTION_TAGS, "c")).join(" AND ");
  const rows = prepared(
    `SELECT c.*, ${tagsColumn(CONNECTION_TAGS, "c")} FROM connections c WHERE ${where} ORDER BY c.created_at`,
  ).all(...tags) as Record<string, unknown>[];
  return rows.map(rowToConnection);
}

export function addConnection(input: ConnectionInput): ConnectionConfig {
  const id = randomUUID();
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

export function updateConnection(id: string, input: Partial<ConnectionInput>): ConnectionConfig | null {
  const existing = getConnection(id);
  if (!existing) return null;
  // A partial update overrides only the keys actually provided. Dropping
  // undefined keys before merging is essential: spreading `{ ...existing,
  // ...input }` with an explicit `undefined` (e.g. writePassword left unchanged)
  // would otherwise blow away the stored value — and node:sqlite cannot bind
  // `undefined`, so the UPDATE would throw "cannot be bound to parameter".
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
    // `merged` holds decrypted values (rowToConnection above), so re-encrypting
    // here is also what upgrades a pre-encryption row the first time it's saved.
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
  // team_connections has no FK on connection_id (see migrations/0021_teams.ts)
  // — without this, a deleted connection leaves an orphaned grant a team
  // keeps "having" forever.
  prepared("DELETE FROM team_connections WHERE connection_id = ?").run(id);
  prepared("DELETE FROM connections WHERE id = ?").run(id);
  invalidateConnections();
}

// ---------- virtual FKs ----------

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

// By primary key. The edit/delete routes used to reach for listVirtualFks()
// and .find() the id out of it, which reads every relationship in the fleet
// and JSON.parses each one's pairs/constants to keep one — synchronously, on
// the event loop, on a path that already knows the exact key it wants.
export function getVirtualFk(id: string): VirtualFk | null {
  const row = prepared("SELECT * FROM virtual_fks WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  return row ? mapVirtualFkRow(row) : null;
}

// Virtual FKs touching one connection, either as source or target — used by
// the per-schema catalog endpoint so a page for connection A doesn't pull in
// every other connection's relationships. `fromSchema`/`toSchema` may still
// be glob patterns, so callers filter down to an exact schema/table
// themselves (see vfkMatchesSource). from_connection/to_connection store the
// connection's stable id (not its mutable name) — renaming a connection must
// not orphan the relationships pointing at it.
export function listVirtualFksForConnection(connectionId: string): VirtualFk[] {
  const rows = prepared("SELECT * FROM virtual_fks WHERE from_connection = ? OR to_connection = ?").all(
    connectionId,
    connectionId,
  ) as Record<string, unknown>[];
  return rows.map(mapVirtualFkRow);
}

export function addVirtualFk(fk: Omit<VirtualFk, "id">): VirtualFk {
  const id = randomUUID();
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

// Replaces every field but the id, so an edit can move a relationship to a
// different target as freely as creating one could.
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
  // A stale id (deleted in another tab) would otherwise report a save that
  // wrote nothing.
  if (res.changes === 0) throw new Error("That relationship no longer exists");
  return { ...fk, id };
}

export function deleteVirtualFk(id: string): void {
  prepared("DELETE FROM virtual_fks WHERE id = ?").run(id);
}

// ---------- overrides ----------

// JSON-encoded array/object columns (primary_key, options, option_labels)
// are all NULL-or-valid-JSON — never partially written — so a parse failure
// only means "nothing stored yet".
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
    primaryKey: parseJsonColumn<string[]>(r.primary_key),
    searchable: !!r.searchable,
    defaultSort: (r.default_sort as string) || null,
    defaultSortDir: (r.default_sort_dir as "asc" | "desc") || null,
    tags: tagNamesForIds(parseJsonColumn<number[]>(r.tag_ids)),
  };
}

// Every override row, for the admin overrides API. Deliberately uncached: it's
// a once-per-page-load read, and holding every connection's rows in memory
// would only serve requests that want a single connection's anyway. The hot
// path is the scoped accessor below.
export function listTableOverrides(): TableOverride[] {
  const rows = prepared("SELECT * FROM table_overrides").all() as Record<string, unknown>[];
  return rows.map(mapTableOverrideRow);
}

// Scoped to one connection — `schema` on a row may be a glob pattern (e.g.
// multi-tenant "org_*"), so callers still resolve the winning override for a
// concrete schema themselves (see resolveTableOverride).
//
// Cached per connection id, which is the hottest read in the app:
// resolveTableOverride is called from displayColumnFor, primaryKeyColumnsFor
// and defaultSortFor — plus once per FK job inside fetchFkLabels — so a single
// listRows request ran a dozen scans of the override table. At 400 rows that
// measured ~2.4ms of *blocking* CPU per request (node:sqlite is synchronous, so
// it stalls the event loop for every other request in flight); at 3000 rows,
// ~17ms. Cached, it's ~7µs. Entry count is bounded by the connection registry.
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
    `INSERT INTO table_overrides (connection_id, schema_name, table_name, hidden, display_column, label, primary_key, searchable, default_sort, default_sort_dir, tag_ids)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (connection_id, schema_name, table_name)
       DO UPDATE SET hidden=excluded.hidden, display_column=excluded.display_column, label=excluded.label,
                     primary_key=excluded.primary_key, searchable=excluded.searchable,
                     default_sort=excluded.default_sort, default_sort_dir=excluded.default_sort_dir,
                     tag_ids=excluded.tag_ids`,
  ).run(
    o.connectionId,
    o.schema,
    o.table,
    o.hidden ? 1 : 0,
    o.displayColumn,
    o.label,
    o.primaryKey ? JSON.stringify(o.primaryKey) : null,
    o.searchable ? 1 : 0,
    o.defaultSort,
    o.defaultSortDir,
    tagIds.length ? JSON.stringify(tagIds) : null,
  );
  listTableOverridesForConnection.invalidate(o.connectionId);
}

const DEFAULT_COLUMN_OVERRIDE_EXTRA: ColumnOverrideExtra = { virtual: false };

function mapColumnOverrideRow(r: Record<string, unknown>): ColumnOverride {
  return {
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

// Uncached, like listTableOverrides — admin API only.
export function listColumnOverrides(): ColumnOverride[] {
  const rows = prepared("SELECT * FROM column_overrides").all() as Record<string, unknown>[];
  return rows.map(mapColumnOverrideRow);
}

// Scoped to one connection — `schema`/`table` on a row may be glob patterns,
// so callers still resolve the winning override for a concrete schema/table
// themselves (see resolveColumnOverrides). Cached per connection id for the
// same reason as the table overrides above: getColumnOverrides runs twice per
// listRows (selectColumnsFor and widgetOverrideColumns) and again on every
// row-editor load.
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

export function setColumnOverride(o: ColumnOverride): void {
  prepared(
    `INSERT INTO column_overrides (connection_id, schema_name, table_name, column_name, label, widget, hidden, hidden_in_grid, show_on_card, readonly, redacted, sort_order, help, options, extra)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (connection_id, schema_name, table_name, column_name)
       DO UPDATE SET label=excluded.label, widget=excluded.widget, hidden=excluded.hidden, hidden_in_grid=excluded.hidden_in_grid,
                     show_on_card=excluded.show_on_card,
                     readonly=excluded.readonly, redacted=excluded.redacted, sort_order=excluded.sort_order, help=excluded.help,
                     options=excluded.options, extra=excluded.extra`,
  ).run(
    o.connectionId,
    o.schema,
    o.table,
    o.column,
    o.label,
    o.widget,
    o.hidden ? 1 : 0,
    o.hiddenInGrid ? 1 : 0,
    o.showOnCard ? 1 : 0,
    o.readonly ? 1 : 0,
    o.redacted ? 1 : 0,
    o.sortOrder,
    o.help,
    o.options ? JSON.stringify(o.options) : null,
    JSON.stringify(o.extra),
  );
  listColumnOverridesForConnection.invalidate(o.connectionId);
}

export function deleteColumnOverride(connectionId: string, schema: string, table: string, column: string): void {
  prepared(
    "DELETE FROM column_overrides WHERE connection_id = ? AND schema_name = ? AND table_name = ? AND column_name = ?",
  ).run(connectionId, schema, table, column);
  listColumnOverridesForConnection.invalidate(connectionId);
}

// ---------- per-user grid column visibility ----------

// { [columnName]: hidden } for one user's view of one table.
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

// Batched form of setUserColumnPref — the "Columns" menu's All/None toggles
// flip every column at once, and firing setUserColumnPref per column meant
// one HTTP request per column (dozens on a wide table, for a single click).
// Same BEGIN/COMMIT-around-a-loop shape as updatePanelLayout above.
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

// ---------- per-user, per-table generic preferences ----------

// One JSON blob per (user, connection, schema, table) — e.g. { viewType,
// groupBy, ... }. Prefer this over a new table+column for every future
// preference; only reach for a dedicated table when a preference needs its
// own indexing/query shape (like user_column_prefs, keyed per-column).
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

// ---------- generic user prefs ----------

// A small per-user key/value store for page-level settings that aren't
// scoped to one table/column (see user_table_prefs/user_column_prefs above
// for those) — e.g. the Ask AI page's selected connection scope. Global
// (not connection-scoped at all); see getUserConnPref/setUserConnPref below
// for the connection-scoped sibling table.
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

// The connection-scoped sibling of getUserPref/setUserPref above — a
// separate table (user_conn_prefs) rather than an optional connectionId here,
// so connection_id there is always a real value with a real FK, never a
// sentinel (see migrations/0025_user_conn_prefs.ts).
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

// ---------- record comments (Phase 8.9) ----------

// Canonical, order-independent string for a PK object so the same row always
// maps to the same key regardless of how the caller built the object.
export function canonicalPkKey(pk: Record<string, unknown>): string {
  const keys = Object.keys(pk).sort();
  return JSON.stringify(keys.map((k) => [k, pk[k] == null ? null : String(pk[k])]));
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
  const id = randomUUID();
  prepared(
    `INSERT INTO record_comments (id, author_id, author_name, connection_id, schema_name, table_name, pk_key, body)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, c.authorId, c.authorName, c.connectionId, c.schema, c.table, c.pkKey, c.body);
  return prepared("SELECT * FROM record_comments WHERE id=?").get(id) as unknown as RecordComment;
}

// Returns the comment's author_id so the route can enforce author-or-admin.
export function getRecordCommentAuthor(id: string): string | null {
  const r = prepared("SELECT author_id FROM record_comments WHERE id=?").get(id) as { author_id?: string } | undefined;
  return r?.author_id ?? null;
}

export function deleteRecordComment(id: string): void {
  prepared("DELETE FROM record_comments WHERE id=?").run(id);
}

// ---------- saved views (Phase 8.3) ----------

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

// Views visible to a user: shared ones + their own private ones.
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
  const id = randomUUID();
  prepared(
    `INSERT INTO saved_views (id, owner_id, shared, connection_id, schema_name, table_name, name, config)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, v.ownerId, v.shared ? 1 : 0, v.connectionId, v.schema, v.table, v.name, JSON.stringify(v.config));
  return rowToSavedView(prepared("SELECT * FROM saved_views WHERE id=?").get(id) as Record<string, unknown>);
}

// Merges `patch` into the row's existing config rather than replacing it
// outright — callers (toggling `hidden`, setting `maxInlineViews`) only ever
// want to touch one key at a time without having to re-send the rest.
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

// ---------- dashboards & panels ----------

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

// Panels for many dashboards in one query rather than one query per
// dashboard — the list is bounded, but an N+1 over a page of 50 is still 50
// round trips to render one screen.
function panelsByDashboard(ids: string[]): Map<string, Panel[]> {
  if (ids.length === 0) return new Map();
  const placeholders = ids.map(() => "?").join(",");
  const rows = prepared(`SELECT * FROM panels WHERE dashboard_id IN (${placeholders})`).all(...ids) as Record<
    string,
    unknown
  >[];
  return Map.groupBy(rows.map(rowToPanel), (p) => p.dashboardId);
}

// Team shares for many dashboards in one query, same reason as
// panelsByDashboard: avoids an N+1 over a page of results.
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

// Keyed lookup, not a scan of the whole table — this runs on every dashboard
// page load and every panel mutation.
export function getDashboard(id: string): Dashboard | null {
  const r = prepared(`SELECT d.*, ${tagsColumn(DASHBOARD_TAGS, "d")} FROM dashboards d WHERE d.id = ?`).get(id) as
    Record<string, unknown> | undefined;
  if (!r) return null;
  return rowToDashboard(r, panelsByDashboard([id]).get(id) ?? [], dashboardTeamsByDashboard([id]).get(id) ?? []);
}

/** Owner id alone, for permission checks that don't need the whole dashboard. */
export function getDashboardOwner(id: string): string | null {
  const r = prepared("SELECT owner_id FROM dashboards WHERE id = ?").get(id) as { owner_id?: string } | undefined;
  return r?.owner_id ?? null;
}

/** Distinct tags in use, for the library's filter facets. */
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
  options?: DashboardOptions;
}

export function addDashboard(input: AddDashboardInput): Dashboard {
  const id = randomUUID();
  prepared(
    "INSERT INTO dashboards (id, name, refresh_seconds, owner_id, shared, options) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(
    id,
    input.name,
    input.refreshSeconds ?? null,
    input.ownerId,
    input.shared === false ? 0 : 1,
    JSON.stringify(input.options ?? {}),
  );
  setTags(DASHBOARD_TAGS, id, input.tags ?? []);
  for (const teamId of input.teamIds ?? []) {
    prepared("INSERT INTO dashboard_teams (dashboard_id, team_id) VALUES (?, ?)").run(id, teamId);
  }
  return getDashboard(id)!;
}

export interface UpdateDashboardFields {
  name?: string;
  refreshSeconds?: number | null;
  variables?: Dashboard["variables"];
  shared?: boolean;
  tags?: string[];
  // Merged into the stored options, not replacing them: a caller toggling one
  // setting shouldn't have to send back every other one to avoid wiping it.
  options?: Partial<DashboardOptions>;
  teamIds?: string[];
}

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

// Neither dashboards.owner_id nor saved_views.owner_id has a cascade or
// reassignment story — deleting a user who still owns rows there would leave
// owner_id pointing at nobody. Counted here so the delete-user route can
// block with a clear message instead of silently producing that.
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

export function addPanel(
  dashboardId: string,
  spec: BlockSpec,
  pos?: { x: number; y: number; w: number; h: number },
): Panel {
  const id = randomUUID();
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

/** Owning dashboard id for a panel, for permission checks that only have the panel id. */
export function getPanelDashboardId(id: string): string | null {
  const r = prepared("SELECT dashboard_id FROM panels WHERE id = ?").get(id) as { dashboard_id?: string } | undefined;
  return r?.dashboard_id ?? null;
}

export function updatePanel(
  id: string,
  fields: { spec?: BlockSpec; x?: number; y?: number; w?: number; h?: number },
): void {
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

// Bulk grid-layout persistence: one drag/resize in the dashboard grid moves
// several panels at once (collision packing), so all positions land in one
// transaction. node:sqlite's DatabaseSync has no `.transaction()` helper
// (unlike better-sqlite3), so this follows the same raw BEGIN/COMMIT/ROLLBACK
// pattern as migrations/runner.ts.
export function updatePanelLayout(
  dashboardId: string,
  items: { id: string; x: number; y: number; w: number; h: number }[],
): void {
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

// ---------- dashboard versions ----------

// One snapshot per Save, capped per dashboard — same "hard cap on the
// autoincrement id" backstop as pruneAudit's AUDIT_MAX_ROWS, just without
// the age-based tiers: a version is small and dashboards don't get saved
// often enough to need a scheduled prune job, so this piggybacks on the
// insert like the audit log's own prune-on-write does.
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

// Replaces the dashboard's name/refresh/variables and every panel with the
// snapshot's — one transaction, so a failure partway through can't leave the
// dashboard with some panels from the old state and some from the restored
// one. Panels get fresh ids (the snapshot's own panels never carried one —
// see DashboardExport's doc comment), same as a JSON import.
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
      insertPanel.run(randomUUID(), dashboardId, JSON.stringify(p.spec), p.x, p.y, p.w, p.h);
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return true;
}

export interface ImportDashboardInput {
  name: string;
  ownerId: string;
  refreshSeconds?: number | null;
  shared?: boolean;
  tags?: string[];
  teamIds?: string[];
  options?: DashboardOptions;
  variables: Dashboard["variables"];
  panels: { spec: BlockSpec; x: number; y: number; w: number; h: number }[];
}

// A dashboard export (AI-generated, JSON-pasted, or a version snapshot) plus
// every one of its panels, in one transaction — so a failure partway through
// (a panel insert, say) can't leave a create-shell-then-PATCH-then-POST
// sequence half-done with no way back to what did get created.
export function importDashboard(input: ImportDashboardInput): Dashboard {
  const id = randomUUID();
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
      insertPanel.run(randomUUID(), id, JSON.stringify(p.spec), p.x, p.y, p.w, p.h);
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return getDashboard(id)!;
}

// ---------- audit ----------

// `actor` holds the user's id — the stable identity, so filtering by a person
// is an exact match against an index and stays correct if their email ever
// changes. The UI resolves it back to an email for display (see audit-tab.tsx).
// Entries with no authenticated user behind them are recorded as "system".
const SYSTEM_ACTOR = "system";

const AUDIT_INSERT =
  "INSERT INTO audit_log (actor, action, sql, connections, row_count, duration_ms, error) VALUES (?, ?, ?, ?, ?, ?, ?)";

// One row's bound parameters, held until its batch is written — distinct
// from (and unrelated to) the AuditRow imported above, which is the shape a
// SELECT against this table actually returns.
type AuditInsertRow = [
  actor: string,
  action: string,
  sql: string | null,
  connections: string | null,
  rowCount: number | null,
  durationMs: number | null,
  error: string | null,
];

// Audit writes are buffered and committed in groups — see lib/batcher.ts for
// the measurements and the durability trade-off. This is the one place in the
// store that batches: everything else here is an admin action, written once.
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
  // Only after COMMIT — pruning may VACUUM, which SQLite refuses to run inside
  // a transaction.
  maybePruneAudit(rows.length);
}

export function logAudit(entry: {
  /** The acting user's id, or omitted for anything the system did itself. */
  actor?: string;
  action: string;
  sql?: string | null;
  connections?: string[] | null;
  rowCount?: number | null;
  durationMs?: number | null;
  error?: string | null;
}): void {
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

/**
 * Writes any buffered audit entries immediately. Reads of the log call this so
 * a just-performed action is never missing from the page that follows it.
 */
export function flushAudit(): void {
  auditBatch.flush();
}

export interface AuditFilters {
  actor?: string; // exact — a user id (see the actor column), served by idx_audit_log_actor
  action?: string; // exact
  connection?: string; // one connection id out of the JSON array in `connections`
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
    // `connections` is a JSON array of connection ids. Matching the quoted
    // element rather than a bare substring keeps one id from matching another
    // that merely contains it.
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
  // Built by concatenation, but only from fixed fragments — every value is
  // bound. That also keeps the statement cache finite: there are 16 possible
  // filter combinations, so at most 16 compiled statements per query shape.
  return { clause: where.length > 0 ? `WHERE ${where.join(" AND ")}` : "", params };
}

export function listAudit(limit = 200, offset = 0, filters: AuditFilters = {}): AuditRow[] {
  // Read-your-writes: an action performed a moment ago may still be buffered,
  // and an audit log that doesn't show what just happened is worse than a slow
  // one.
  flushAudit();
  const { clause, params } = buildAuditWhere(filters);
  // Both id columns are resolved to their labels here rather than by the
  // client, which would otherwise need the whole user table and the whole
  // connection registry in memory just to caption 50 rows.
  //
  //  - actor is a plain user id, so an ordinary LEFT JOIN does it.
  //  - connections is a JSON array of connection ids, so json_each expands it
  //    into rows to join against, and json_group_array folds the names back
  //    into one array per entry.
  //
  // COALESCE keeps the raw id when the row it points at is gone: a deleted user
  // or connection must not erase the record of who acted or what was touched.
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

// SQLite's LIKE has no default escape character, so the queries above declare
// one and this escapes it along with the two metacharacters. `_` matters more
// than it looks here: connection names are lowercase identifiers and emails are
// full of underscores, so treating it as a wildcard would quietly match the
// wrong rows. Same rule as escapeLike in lib/data/filters.ts, kept local so the
// metadata store doesn't take a dependency on the data-browser layer.
function escapeSqliteLike(s: string): string {
  return s.replace(/[\\%_]/g, (m) => `\\${m}`);
}

// ---------- audit retention ----------

// Actions that are machine-driven reads rather than changes to anything. They
// carry the short retention window; everything else — creates, updates,
// deletes, imports, and any entry with an error — is the audit trail proper and
// is kept far longer. See config/audit.ts.
const AUDIT_READ_ACTIONS = ["query", "query_cached", "federated_query"];

let writesSincePrune = 0;

// Pruning has no scheduler behind it: it piggybacks on the writes it is meant
// to bound, which means it works identically whether the app runs as a
// long-lived server or is restarted constantly. instrumentation.ts also calls
// pruneAudit() once at boot so a deployment that has been idle (or was updated
// with a tighter policy) is tidied without waiting for traffic.
function maybePruneAudit(writes: number): void {
  if (AUDIT_PRUNE_EVERY_N_WRITES <= 0) return;
  writesSincePrune += writes;
  if (writesSincePrune < AUDIT_PRUNE_EVERY_N_WRITES) return;
  writesSincePrune = 0;
  try {
    pruneAudit();
  } catch {
    // Retention is housekeeping — never fail the request that happened to be
    // the one that tripped the counter.
  }
}

function cutoff(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().replace("T", " ").slice(0, 19);
}

/**
 * Applies the retention policy: the per-tier age windows, then the hard row
 * cap. Returns how many rows were removed. Safe to call at any time — it's
 * driven entirely by config, holds no state, and is idempotent once the log is
 * already inside the policy.
 */
export function pruneAudit(): number {
  // Buffered entries are part of the log for retention purposes; counting
  // without them would misjudge both the row cap and the VACUUM threshold.
  flushAudit();
  const before = countAudit();
  if (before === 0) return 0;
  const reads = AUDIT_READ_ACTIONS.map(() => "?").join(", ");

  let removed = 0;
  if (AUDIT_READ_RETENTION_DAYS > 0) {
    // Reads only — and only those that succeeded. A failed query is kept on the
    // long schedule below along with the writes.
    removed += prepared(`DELETE FROM audit_log WHERE created_at < ? AND error IS NULL AND action IN (${reads})`).run(
      cutoff(AUDIT_READ_RETENTION_DAYS),
      ...AUDIT_READ_ACTIONS,
    ).changes as number;
  }
  if (AUDIT_WRITE_RETENTION_DAYS > 0) {
    // Everything else, including reads that errored.
    removed += prepared(
      `DELETE FROM audit_log WHERE created_at < ? AND (error IS NOT NULL OR action NOT IN (${reads}))`,
    ).run(cutoff(AUDIT_WRITE_RETENTION_DAYS), ...AUDIT_READ_ACTIONS).changes as number;
  }

  // The cap is last, so it acts as the backstop when traffic inside the window
  // alone would blow past it. `id` is AUTOINCREMENT and therefore monotonic
  // with time, so "oldest" is just "lowest id" and this rides the primary key —
  // no scan, and no dependence on created_at's format.
  if (AUDIT_MAX_ROWS > 0) {
    const remaining = before - removed;
    if (remaining > AUDIT_MAX_ROWS) {
      const maxId = (prepared("SELECT MAX(id) AS m FROM audit_log").get() as { m: number | null }).m;
      if (maxId !== null) {
        removed += prepared("DELETE FROM audit_log WHERE id <= ?").run(maxId - AUDIT_MAX_ROWS).changes as number;
      }
    }
  }

  // Freed pages get reused by later inserts, so the file plateaus at the size
  // of the window on its own — VACUUM is only worth its exclusive-lock rewrite
  // when a prune released a large share of the table, i.e. the first run or
  // just after the policy was tightened.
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

// ---------- export jobs ----------
// Background CSV/JSON table exports — see app/api/data/crud.ts's runExport
// for the actual streaming/write side. This is just the job record: create
// on queue, update as it progresses, prune what's aged out.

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
  const id = randomUUID();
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

// Newest first, capped — the Exports settings tab's "my job history" list.
export function listExportJobsForUser(userId: string, limit = 50): ExportJobRow[] {
  const rows = prepared("SELECT * FROM export_jobs WHERE user_id = ? ORDER BY created_at DESC LIMIT ?").all(
    userId,
    limit,
  ) as Record<string, unknown>[];
  return rows.map(rowToExportJob);
}

// User-initiated removal from the Exports settings tab's history list — a
// finished (done/error/cancelled) job the TTL sweep hasn't gotten to yet.
// Deletes any leftover file too so a "Remove"d row doesn't just hide the
// job while leaving its file to be reaped later on its own.
export function deleteExportJob(id: string): void {
  const job = getExportJob(id);
  if (!job) return;
  deleteExportJobFile(job.filePath);
  prepared("DELETE FROM export_jobs WHERE id = ?").run(id);
}

// Fire-and-forget async unlink, not unlinkSync: this runs inline inside
// createExportJob (called synchronously from the export route before it
// returns a response), and a blocking fs call there would stall every other
// concurrent request on the process for as long as it takes — the same class
// of blocking this whole feature exists to get away from. Nothing here
// awaits the deletion; the row is already gone from the query's perspective
// once pruneExportJobs' DELETE runs, so a slightly-delayed unlink is fine.
function deleteExportJobFile(filePath: string | null): void {
  if (!filePath) return;
  unlink(filePath).catch(() => {
    // Already gone (downloaded-and-deleted, or never got past 'queued') —
    // the row is what's being pruned, a missing file isn't an error here.
  });
}

// TTL sweep, run opportunistically from createExportJob rather than a
// scheduler — same reasoning as pruneAudit, just simpler (no age tiers, one
// window for finished jobs and a longer one to reap a crash-orphaned
// queued/running row and whatever partial file it left behind).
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
