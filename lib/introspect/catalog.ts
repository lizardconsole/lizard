import {
  type Catalog,
  type ConnectionCatalog,
  type ConnectionConfig,
  type SchemaCatalog,
  type TableInfo,
  type ColumnEnum,
  type ColumnInfo,
  type ForeignKeyInfo,
  type CheckConstraintInfo,
} from "@/lib/types";
import { LRUCache } from "lru-cache";
import { leadingIndexColumns } from "@/lib/introspect/heuristics";
import { introspectMongo } from "@/app/api/database/mongo/introspect";
import { introspectMysql } from "@/app/api/database/mysql/introspect";
import { getPool } from "@/app/api/database/postgres/pool";
import { getConnections, listVirtualFksForConnections, onConnectionChange } from "@/lib/metadata/store";
import { mapWithConcurrency } from "@/lib/concurrency";
import { NEVER_ABORTED, timeout } from "@/lib/promise";
import { errorMessage, CrudError } from "@/lib/errors";
import { bus } from "@/lib/bus";
import { hashKey } from "@tanstack/react-query";
import { cacheNamespace, type CacheNamespace } from "@/lib/cache";
import { createGlobal } from "@/lib/global";
import { logger } from "@/lib/logger";
import { isPresent } from "@/lib/utils";
import { supportsSchemas } from "@/lib/connection-files";
import { withAnnotations } from "./descriptions";
import { CATALOG_CACHE_TTL, CATALOG_CACHE_MAX_COLUMNS, CATALOG_INTROSPECT_CONCURRENCY, CATALOG_INTROSPECT_TIMEOUT } from "@/config";

const SYSTEM_SCHEMAS = ["pg_catalog", "information_schema", "pg_toast"];

interface SchemaNameRow {
  nspname: string;
}

function catalogSize(catalog: ConnectionCatalog): number {
  let columns = 0;
  for (const schema of catalog.schemas) {
    for (const t of schema.tables) columns += t.columns.length;
  }
  return Math.max(1, columns);
}

interface CatalogFetchContext {
  conn: ConnectionConfig;
  refresh: boolean;
}

interface CatalogInvalidation {
  connectionId: string | null;
  origin: string;
}

const CATALOG_INVALIDATE_CHANNEL = "catalog-invalidate";

const SHARED_CATALOG_NAMESPACE = "catalog-v7";

const CATALOG_LOAD_ATTEMPTS = 3;

interface EnumRow {
  udt_schema: string;
  enum_values: string[] | null;
  array_elem_enum_schema: string | null;
}

function columnEnum(row: EnumRow): ColumnEnum | null {
  if (row.enum_values) return { schema: row.udt_schema, values: row.enum_values, labels: {} };
  if (row.array_elem_enum_schema) return { schema: row.array_elem_enum_schema, values: [], labels: {} };
  return null;
}

function sharedCatalogs() {
  return cacheNamespace(SHARED_CATALOG_NAMESPACE);
}

async function readSharedCatalog(connectionId: string): Promise<ConnectionCatalog | undefined> {
  try {
    return await sharedCatalogs().get<ConnectionCatalog>(connectionId);
  } catch (err) {
    logger.warn({ err, connectionId }, "shared catalog read failed");
    return undefined;
  }
}

const pendingDrops = createGlobal("catalog.pending-drops", () => new Set<Promise<void>>());

const generations = createGlobal("catalog.generations", () => ({ all: 0, byId: new Map<string, number>() }));

function catalogGeneration(connectionId: string): string {
  return `${generations.all}:${generations.byId.get(connectionId) ?? 0}`;
}

function bumpGeneration(connectionId: string | null): void {
  if (connectionId) generations.byId.set(connectionId, (generations.byId.get(connectionId) ?? 0) + 1);
  else generations.all++;
}

async function fetchCatalog(connectionId: string, { conn, refresh }: CatalogFetchContext): Promise<ConnectionCatalog> {
  const generation = catalogGeneration(connectionId);
  await Promise.all(pendingDrops);
  const shared = refresh ? undefined : await readSharedCatalog(connectionId);
  if (shared) return shared;
  const introspected = await introspectWithTimeout(conn);
  const catalog = supportsSchemas(conn) ? introspected : withoutSchemas(introspected);
  if (!catalog.error && generation === catalogGeneration(connectionId)) {
    await sharedCatalogs()
      .set(connectionId, catalog, CATALOG_CACHE_TTL)
      .catch((err: unknown) => logger.warn({ err, connectionId }, "shared catalog write failed"));
  }
  return catalog;
}

function withoutSchemas(catalog: ConnectionCatalog): ConnectionCatalog {
  const tables = catalog.schemas.flatMap((s) => s.tables);
  return {
    ...catalog,
    schemas: [
      {
        name: null,
        tables: tables.map((t) => ({
          ...t,
          foreignKeys: t.foreignKeys.map((fk) => ({ ...fk, referencedSchema: null })),
        })),
      },
    ],
  };
}

const cache = createGlobal(
  "catalog.local-cache",
  () =>
    new LRUCache<string, ConnectionCatalog, CatalogFetchContext>({
      maxSize: CATALOG_CACHE_MAX_COLUMNS,
      sizeCalculation: catalogSize,
      ttl: CATALOG_CACHE_TTL,
      allowStale: true,
      noDeleteOnFetchRejection: true,
      allowStaleOnFetchAbort: true,
      fetchMethod: (key, _stale, { context }) => fetchCatalog(key, context),
    }),
);

function introspectWithTimeout(conn: ConnectionConfig): Promise<ConnectionCatalog> {
  return timeout(introspect(conn), CATALOG_INTROSPECT_TIMEOUT, {
    message: `Introspecting "${conn.name}" timed out after ${CATALOG_INTROSPECT_TIMEOUT}ms`,
  });
}

export interface GetCatalogOptions {
  connections: string[];
  refresh?: boolean;
  signal?: AbortSignal;
}

function assertNotAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new CrudError("Request cancelled", 499);
}

export async function getCatalog(opts: GetCatalogOptions): Promise<Catalog> {
  const { connections, refresh = false, signal } = opts;
  if (!connections || connections.length === 0) {
    throw new Error("getCatalog requires at least one connection");
  }
  assertNotAborted(signal);
  const found = (await getConnections(connections)).filter(isPresent).filter((c) => !c.disabled);
  const conns = [...new Map(found.map((c) => [c.id, c])).values()];
  const results = await mapWithConcurrency(conns, CATALOG_INTROSPECT_CONCURRENCY, async (c) =>
    withAnnotations(await getConnectionCatalog(c, refresh)),
  );
  assertNotAborted(signal);
  const byId = new Map(conns.map((c) => [c.id, c]));
  return {
    connections: results.map((r) => {
      const conn = byId.get(r.connectionId);
      return { ...r, tags: conn?.tags ?? [], description: conn?.description ?? null };
    }),
    virtualFks: await listVirtualFksForConnections(conns.map((c) => c.id)),
  };
}

async function loadCatalog(conn: ConnectionConfig, refresh: boolean): Promise<ConnectionCatalog> {
  for (let attempt = 0; attempt < CATALOG_LOAD_ATTEMPTS; attempt++) {
    const catalog = await cache.fetch(conn.id, {
      context: { conn, refresh },
      forceRefresh: refresh,
      allowStale: !refresh,
      allowStaleOnFetchRejection: cache.peek(conn.id, { allowStale: true }) !== undefined,
    });
    if (catalog) return catalog;
  }
  throw new Error(`The tables of "${conn.name}" kept changing while they were being read. Try again.`);
}

export async function getConnectionCatalog(conn: ConnectionConfig, refresh = false): Promise<ConnectionCatalog> {
  try {
    return await loadCatalog(conn, refresh);
  } catch (e) {
    return {
      connectionId: conn.id,
      connectionName: conn.name,
      engine: conn.engine,
      database: conn.database,
      schemas: [],
      fetchedAt: new Date().toISOString(),
      error: errorMessage(e),
    };
  }
}

function dropLocalCatalog(connectionId: string | null): void {
  bumpGeneration(connectionId);
  if (connectionId) cache.delete(connectionId);
  else cache.clear();
}

createGlobal("catalog.invalidate.bus", () => {
  bus.addEventListener(CATALOG_INVALIDATE_CHANNEL, (e) => {
    const detail = (e as CustomEvent<CatalogInvalidation>).detail;
    if (detail && detail.origin !== bus.instanceId) dropLocalCatalog(detail.connectionId);
  });
});

type CatalogInvalidateListener = (connectionId: string | null) => void;

const invalidateListeners = createGlobal("catalog.invalidate.listeners", () => new Set<CatalogInvalidateListener>());

export function onCatalogInvalidate(listener: CatalogInvalidateListener): () => void {
  invalidateListeners.add(listener);
  return () => invalidateListeners.delete(listener);
}

async function dropShared(namespace: CacheNamespace, connectionId: string | null): Promise<void> {
  await (connectionId ? namespace.delete(connectionId) : namespace.clear());
}

async function dropSharedCatalog(connectionId: string | null): Promise<void> {
  try {
    await Promise.all([dropShared(sharedCatalogs(), connectionId), dropShared(sharedSchemaNames(), connectionId)]);
  } catch (err) {
    logger.warn({ err, connectionId }, "shared catalog invalidation failed");
  }
}

export function invalidateCatalog(connectionId?: string): void {
  const id = connectionId ?? null;
  dropLocalCatalog(id);
  for (const listener of invalidateListeners) listener(id);
  const drop = dropSharedCatalog(id);
  pendingDrops.add(drop);
  void drop.then(() => {
    pendingDrops.delete(drop);
    bus.dispatch(
      new CustomEvent(CATALOG_INVALIDATE_CHANNEL, {
        detail: { connectionId: id, origin: bus.instanceId } satisfies CatalogInvalidation,
      }),
    );
  });
}

onConnectionChange((connectionId) => invalidateCatalog(connectionId));

const SCHEMA_NAMES_TTL = 60_000;

interface CachedSchemaNames {
  allowed: string;
  names: string[];
}

function sharedSchemaNames() {
  return cacheNamespace("schema-names");
}

export async function listSchemaNames(conn: ConnectionConfig): Promise<string[]> {
  if (conn.engine === "duckdb") return (await getConnectionCatalog(conn)).schemas.flatMap((s) => s.name ?? []);
  if (conn.engine !== "postgres") return [];
  return cachedPostgresSchemaNames(conn);
}

export async function cachedPostgresSchemaNames(conn: ConnectionConfig): Promise<string[]> {
  const allowed = hashKey([conn.allowedSchemas]);
  const namespace = sharedSchemaNames();
  await Promise.all(pendingDrops);
  const hit = await namespace.get<CachedSchemaNames>(conn.id).catch(() => undefined);
  if (hit?.allowed === allowed) return hit.names;
  const generation = catalogGeneration(conn.id);
  const names = await listPostgresSchemaNames(conn);
  if (generation === catalogGeneration(conn.id)) {
    await namespace
      .set(conn.id, { allowed, names } satisfies CachedSchemaNames, SCHEMA_NAMES_TTL)
      .catch((err: unknown) => logger.warn({ err, connectionId: conn.id }, "schema names cache write failed"));
  }
  return names;
}

async function listPostgresSchemaNames(conn: ConnectionConfig): Promise<string[]> {
  const pool = getPool(conn, "read");
  const schemasRes = await pool.query<SchemaNameRow>(
    `SELECT nspname FROM pg_namespace
     WHERE nspname NOT LIKE 'pg\\_%' AND nspname <> 'information_schema'
       AND has_schema_privilege(oid, 'USAGE')
     ORDER BY nspname`,
  );
  let schemaNames = schemasRes.rows.map((r) => r.nspname).filter((n) => !SYSTEM_SCHEMAS.includes(n));
  if (conn.allowedSchemas && conn.allowedSchemas.length > 0) {
    schemaNames = schemaNames.filter((n) => conn.allowedSchemas!.includes(n));
  }
  return schemaNames;
}

async function introspect(conn: ConnectionConfig): Promise<ConnectionCatalog> {
  if (conn.engine === "mysql") {
    return introspectMysql(conn);
  }
  if (conn.engine === "mongo") {
    return introspectMongo(conn);
  }
  if (conn.engine === "duckdb") {
    const { introspectFile } = await import("@/app/api/database/duckdb/introspect");
    return introspectFile(conn, { signal: NEVER_ABORTED });
  }

  const pool = getPool(conn, "read");
  const schemaNames = await listPostgresSchemaNames(conn);
  if (schemaNames.length === 0) {
    return {
      connectionId: conn.id,
      connectionName: conn.name,
      engine: conn.engine,
      database: conn.database,
      schemas: [],
      fetchedAt: new Date().toISOString(),
    };
  }

  const tablesRes = await pool.query(
    `WITH RECURSIVE parts AS (
       SELECT c.oid AS root, c.oid AS rel
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE c.relkind IN ('r', 'p', 'm') AND n.nspname = ANY($1)
       UNION ALL
       SELECT p.root, i.inhrelid
       FROM parts p
       JOIN pg_class pc ON pc.oid = p.rel AND pc.relkind = 'p'
       JOIN pg_inherits i ON i.inhparent = p.rel
     ),
     sizes AS (
       SELECT p.root,
              sum(GREATEST(r.relpages, 0)::bigint + COALESCE(GREATEST(t.relpages, 0), 0) + COALESCE(ix.pages, 0))
                * current_setting('block_size')::bigint AS size_bytes,
              bool_or(r.relkind <> 'p' AND r.reltuples >= 0) AS analyzed
       FROM parts p
       JOIN pg_class r ON r.oid = p.rel
       LEFT JOIN pg_class t ON t.oid = r.reltoastrelid
       LEFT JOIN LATERAL (
         SELECT sum(GREATEST(ic.relpages, 0))::bigint AS pages
         FROM pg_index x
         JOIN pg_class ic ON ic.oid = x.indexrelid
         WHERE x.indrelid = r.oid OR x.indrelid = r.reltoastrelid
       ) ix ON true
       GROUP BY p.root
     )
     SELECT n.nspname AS schema, c.relname AS name,
            CASE c.relkind WHEN 'v' THEN 'view' WHEN 'm' THEN 'view' ELSE 'table' END AS kind,
            c.reltuples::bigint AS row_estimate,
            CASE WHEN s.analyzed THEN s.size_bytes END AS size_bytes,
            obj_description(c.oid, 'pg_class') AS comment
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     LEFT JOIN sizes s ON s.root = c.oid
     WHERE c.relkind IN ('r', 'p', 'v', 'm') AND n.nspname = ANY($1)
       AND has_any_column_privilege(c.oid, 'SELECT')
     ORDER BY n.nspname, c.relname`,
    [schemaNames],
  );

  const columnsRes = await pool.query(
    `SELECT c.table_schema, c.table_name, c.column_name, c.ordinal_position,
            c.is_nullable, c.column_default, c.data_type, c.udt_name, c.udt_schema,
            c.character_maximum_length, c.numeric_precision, c.numeric_scale,
            (c.is_generated = 'ALWAYS' OR c.identity_generation IS NOT NULL
             OR c.column_default LIKE 'nextval(%') AS is_generated,
            col_description(pc.oid, c.ordinal_position) AS comment,
            CASE WHEN t.typtype = 'e' THEN
              (SELECT array_agg(e.enumlabel::text ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid = t.oid)::text[]
            END AS enum_values,
            CASE WHEN et.typtype = 'e' THEN
              (SELECT nspname FROM pg_namespace WHERE oid = et.typnamespace)
            END AS array_elem_enum_schema
     FROM information_schema.columns c
     JOIN pg_class pc ON pc.relname = c.table_name
     JOIN pg_namespace pn ON pn.oid = pc.relnamespace AND pn.nspname = c.table_schema
     LEFT JOIN pg_type t ON t.typname = c.udt_name
       AND t.typnamespace = (SELECT oid FROM pg_namespace WHERE nspname = c.udt_schema)
     LEFT JOIN pg_type et ON et.oid = NULLIF(t.typelem, 0)
     WHERE c.table_schema = ANY($1)
     ORDER BY c.table_schema, c.table_name, c.ordinal_position`,
    [schemaNames],
  );

  const consRes = await pool.query(
    `SELECT n.nspname AS schema, rel.relname AS table, con.conname, con.contype,
            (SELECT array_agg(a.attname::text ORDER BY u.ord)
             FROM unnest(con.conkey) WITH ORDINALITY AS u(attnum, ord)
             JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = u.attnum)::text[] AS columns,
            fn.nspname AS ref_schema, frel.relname AS ref_table,
            (SELECT array_agg(a.attname::text ORDER BY u.ord)
             FROM unnest(con.confkey) WITH ORDINALITY AS u(attnum, ord)
             JOIN pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = u.attnum)::text[] AS ref_columns,
            pg_get_constraintdef(con.oid) AS definition
     FROM pg_constraint con
     JOIN pg_class rel ON rel.oid = con.conrelid
     JOIN pg_namespace n ON n.oid = rel.relnamespace
     LEFT JOIN pg_class frel ON frel.oid = con.confrelid
     LEFT JOIN pg_namespace fn ON fn.oid = frel.relnamespace
     WHERE n.nspname = ANY($1) AND con.contype IN ('p', 'f', 'u', 'c')
       AND (con.contype <> 'f' OR has_any_column_privilege(con.confrelid, 'SELECT'))`,
    [schemaNames],
  );

  const indexRes = await pool.query(
    `SELECT n.nspname AS schema, rel.relname AS table,
            ic.relname AS name,
            idx.indisunique AS is_unique,
            idx.indisprimary AS is_primary,
            am.amname AS method,
            (idx.indpred IS NOT NULL) AS is_partial,
            idx.indisvalid AS is_valid,
            (SELECT array_agg(COALESCE(a.attname::text, '(expression)') ORDER BY k.ord)
               FROM unnest(idx.indkey) WITH ORDINALITY AS k(attnum, ord)
               LEFT JOIN pg_attribute a
                 ON a.attrelid = idx.indrelid AND a.attnum = k.attnum AND k.attnum > 0
              WHERE k.ord <= idx.indnkeyatts) AS columns
     FROM pg_index idx
     JOIN pg_class rel ON rel.oid = idx.indrelid
     JOIN pg_class ic ON ic.oid = idx.indexrelid
     JOIN pg_am am ON am.oid = ic.relam
     JOIN pg_namespace n ON n.oid = rel.relnamespace
     WHERE n.nspname = ANY($1)`,
    [schemaNames],
  );

  const bySchema = new Map<string, SchemaCatalog>();
  for (const name of schemaNames) bySchema.set(name, { name, tables: [] });
  const tableMap = new Map<string, TableInfo>();
  for (const t of tablesRes.rows) {
    const table: TableInfo = {
      name: t.name,
      kind: t.kind,
      comment: t.comment,
      rowEstimate: Number(t.row_estimate),
      sizeBytes: t.size_bytes == null ? undefined : Number(t.size_bytes),
      columns: [],
      primaryKey: [],
      foreignKeys: [],
      uniqueConstraints: [],
      checkConstraints: [],
      indexedColumns: [],
      indexes: [],
    };
    tableMap.set(`${t.schema}.${t.name}`, table);
    bySchema.get(t.schema)?.tables.push(table);
  }

  for (const c of columnsRes.rows) {
    const table = tableMap.get(`${c.table_schema}.${c.table_name}`);
    if (!table) continue;
    const col: ColumnInfo = {
      name: c.column_name,
      dataType: c.data_type,
      udtName: c.udt_name,
      nullable: c.is_nullable === "YES",
      default: c.column_default,
      isGenerated: !!c.is_generated,
      ordinal: c.ordinal_position,
      comment: c.comment,
      enum: columnEnum(c),
      maxLength: c.character_maximum_length,
      numeric: c.numeric_precision == null ? null : { precision: c.numeric_precision, scale: c.numeric_scale, unsigned: false },
    };
    table.columns.push(col);
  }

  for (const con of consRes.rows) {
    const table = tableMap.get(`${con.schema}.${con.table}`);
    if (!table || !con.columns) continue;
    if (con.contype === "p") {
      table.primaryKey = con.columns;
    } else if (con.contype === "f") {
      const fk: ForeignKeyInfo = {
        constraintName: con.conname,
        columns: con.columns,
        referencedSchema: con.ref_schema,
        referencedTable: con.ref_table,
        referencedColumns: con.ref_columns,
      };
      table.foreignKeys.push(fk);
    } else if (con.contype === "u") {
      table.uniqueConstraints.push(con.columns);
    } else if (con.contype === "c") {
      table.checkConstraints.push(parseCheck(con.conname, con.definition, con.columns));
    }
  }

  for (const r of indexRes.rows) {
    const table = tableMap.get(`${r.schema}.${r.table}`);
    if (!table || !r.columns) continue;
    table.indexes.push({
      name: r.name,
      columns: r.columns,
      unique: r.is_unique,
      primary: r.is_primary,
      method: r.method ?? "",
      partial: r.is_partial,
      ...(!r.is_valid && { invalid: true }),
    });
  }
  for (const table of tableMap.values()) {
    table.indexedColumns = leadingIndexColumns(table.indexes);
  }

  return {
    connectionId: conn.id,
    connectionName: conn.name,
    engine: conn.engine,
    database: conn.database,
    schemas: [...bySchema.values()].filter((s) => s.tables.length > 0),
    fetchedAt: new Date().toISOString(),
  };
}

function parseCheck(name: string, definition: string, columns: string[]): CheckConstraintInfo {
  const result: CheckConstraintInfo = { name, expression: definition, inColumn: null, inValues: null };
  const m = definition.match(/\(?\(?(\w+)\)?(?:::\w+(?:\s+\w+)*)?\s*=\s*ANY\s*\(\s*(?:\()?ARRAY\[(.+?)\]/i);
  if (m && columns.length === 1) {
    const values = [...(m[2] ?? "").matchAll(/'((?:[^']|'')*)'/g)].map((v) => (v[1] ?? "").replace(/''/g, "'"));
    if (values.length > 0) {
      result.inColumn = columns[0] ?? null;
      result.inValues = values;
    }
  }
  return result;
}
