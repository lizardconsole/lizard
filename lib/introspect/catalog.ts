// Introspection service: builds a normalized catalog across all registered
// connections and schemas from pg_catalog/information_schema. Cached per
// connection with a TTL; refresh on demand.
import type {
  Catalog,
  ConnectionCatalog,
  ConnectionConfig,
  SchemaCatalog,
  TableInfo,
  ColumnInfo,
  ForeignKeyInfo,
  CheckConstraintInfo,
} from "@/lib/types";
import { LRUCache } from "lru-cache";
import { leadingIndexColumns } from "@/lib/introspect/heuristics";
import { getPool } from "@/app/api/database/postgres/pool";
import { listConnections, listVirtualFks } from "@/lib/metadata/store";
import { mapWithConcurrency } from "@/lib/concurrency";
import { withTimeout } from "@/lib/timeout";
import {
  CATALOG_CACHE_TTL_MS,
  CATALOG_CACHE_MAX_COLUMNS,
  CATALOG_INTROSPECT_CONCURRENCY,
  CATALOG_INTROSPECT_TIMEOUT_MS,
} from "@/config";

const SYSTEM_SCHEMAS = ["pg_catalog", "information_schema", "pg_toast"];

// Columns dominate a catalog's memory footprint, so they're what the cache
// is sized by — see CATALOG_CACHE_MAX_COLUMNS for why a column budget holds
// up across fleet shapes where an entry count doesn't. The floor of 1 keeps
// an empty catalog from being free (and so uncountable) in the LRU.
function catalogSize(catalog: ConnectionCatalog): number {
  let columns = 0;
  for (const schema of catalog.schemas) {
    for (const t of schema.tables) columns += t.columns.length;
  }
  return Math.max(1, columns);
}

// In-memory, per-connection catalog cache, bounded by total columns rather
// than entry count (same convention as lib/query-cache.ts) so neither a few
// enormous schemas nor a thousand tiny microservice databases can grow it
// without limit.
//
// Stale-while-revalidate, via fetchMethod + allowStale: once a connection
// has been introspected, expiry never blocks a caller again. The expired
// entry is served immediately and the re-introspection runs behind the
// request. That matters most for the AI routes, where introspection is
// pure dead time before the model is asked anything — under a plain TTL
// cache every question asked after the window had to sit through a full
// pg_catalog sweep first.
//
// allowStaleOnFetchRejection/Abort extend the same preference to failure:
// planning against a slightly stale schema beats failing outright because
// the database happened to be unreachable at refresh time.
const cache = new LRUCache<string, ConnectionCatalog, ConnectionConfig>({
  maxSize: CATALOG_CACHE_MAX_COLUMNS,
  sizeCalculation: catalogSize,
  ttl: CATALOG_CACHE_TTL_MS,
  allowStale: true,
  allowStaleOnFetchRejection: true,
  allowStaleOnFetchAbort: true,
  fetchMethod: (_key, _stale, { context }) => introspectWithTimeout(context),
});

// A hung introspection would otherwise hold the whole request open until
// Next's own maxDuration killed it — see CATALOG_INTROSPECT_TIMEOUT_MS.
function introspectWithTimeout(conn: ConnectionConfig): Promise<ConnectionCatalog> {
  return withTimeout(
    introspect(conn),
    CATALOG_INTROSPECT_TIMEOUT_MS,
    `Introspecting "${conn.name}" timed out after ${CATALOG_INTROSPECT_TIMEOUT_MS}ms`,
  );
}

// `scope` limits everything — the connections query and the introspection
// that follows — to the named connections instead of the whole registry.
/**
 * Introspects the named connections into one catalog.
 *
 * `scope` is REQUIRED and must be non-empty. There is deliberately no way to
 * ask for "the whole fleet": this deployment runs a database per
 * microservice, so an unscoped call means introspecting a thousand hosts to
 * answer a question about one. Every feature here is scoped to connections
 * the user actually picked, and a feature that can't express a scope is one
 * we don't ship rather than one that fans out — see the callers in
 * app/api/explore and app/api/ai, all of which take a connection from the UI.
 *
 * Enforced at runtime, not just in the type, because `scope` arrives from
 * request bodies where a `[]` or a dropped field would otherwise silently
 * mean "everything" — which is exactly the failure this signature exists to
 * make impossible.
 */
export async function getCatalog(opts: { scope: string[]; refresh?: boolean }): Promise<Catalog> {
  const { scope, refresh = false } = opts;
  if (!scope || scope.length === 0) {
    throw new Error("getCatalog requires a non-empty connection scope");
  }
  const conns = listConnections(scope).filter((c) => !c.disabled);
  // Bounded fan-out even so: a scope can legitimately name a few dozen
  // connections, and Promise.all over those would still open every TCP
  // connection and fire every pg_catalog query in one tick.
  const results = await mapWithConcurrency(conns, CATALOG_INTROSPECT_CONCURRENCY, (c) =>
    getConnectionCatalog(c, refresh),
  );
  return { connections: results, virtualFks: listVirtualFks() };
}

export async function getConnectionCatalog(conn: ConnectionConfig, refresh = false): Promise<ConnectionCatalog> {
  try {
    // fetch() (not get()) so concurrent callers for the same connection share
    // one in-flight introspection instead of each starting their own — the
    // AI routes and the browse UI regularly ask for the same catalog at once.
    //
    // allowStale is turned OFF for an explicit refresh, and that is load
    // bearing: lru-cache's forceRefresh starts the re-introspection but still
    // hands back the cached value when allowStale is on, which would make
    // "Refresh schema" a no-op that returns exactly what the caller was
    // trying to get rid of. Off, the fetch promise itself is awaited.
    const catalog = await cache.fetch(conn.id, { context: conn, forceRefresh: refresh, allowStale: !refresh });
    if (catalog) return catalog;
    throw new Error("Introspection returned no catalog");
  } catch (e) {
    // Not cached: an unreachable connection shouldn't pin an error entry in
    // place of a previously good catalog, and shouldn't be remembered as
    // broken for the whole TTL either.
    return {
      connectionId: conn.id,
      connectionName: conn.name,
      engine: conn.engine,
      database: conn.database,
      schemas: [],
      fetchedAt: new Date().toISOString(),
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

export function invalidateCatalog(connectionId?: string): void {
  if (connectionId) cache.delete(connectionId);
  else cache.clear();
}

// Cheap, connection-scoped schema name list — no table/column/FK/index
// introspection at all. For MySQL/Mongo a connection maps to exactly one
// schema named after the database, so this is a pure local computation, no
// query needed; only Postgres genuinely has to ask the server (a single
// pg_namespace lookup, nothing like the full introspect() below). This is
// what /api/catalog/[connection]/schemas calls, lazily, once a connection is
// actually selected — see that route for why: the old /api/catalog listed
// every registered connection's schemas eagerly via full introspect(),
// which meant one slow/unreachable connection stalled the whole app.
export async function listSchemaNames(conn: ConnectionConfig): Promise<string[]> {
  if (conn.engine !== "postgres") return [conn.database];
  return listPostgresSchemaNames(conn);
}

async function listPostgresSchemaNames(conn: ConnectionConfig): Promise<string[]> {
  const pool = getPool(conn, "read");
  const schemasRes = await pool.query<{ nspname: string }>(
    `SELECT nspname FROM pg_namespace
     WHERE nspname NOT LIKE 'pg\\_%' AND nspname <> 'information_schema'
     ORDER BY nspname`,
  );
  let schemaNames = schemasRes.rows.map((r) => r.nspname).filter((n) => !SYSTEM_SCHEMAS.includes(n));
  if (conn.allowedSchemas && conn.allowedSchemas.length > 0) {
    schemaNames = schemaNames.filter((n) => conn.allowedSchemas!.includes(n));
  }
  return schemaNames;
}

async function introspect(conn: ConnectionConfig): Promise<ConnectionCatalog> {
  // Engine dispatch. MySQL/Mongo introspectors are lazy-imported so their
  // drivers stay out of the module graph for Postgres-only deployments.
  if (conn.engine === "mysql") {
    const { introspectMysql } = await import("@/app/api/database/mysql/introspect");
    return introspectMysql(conn);
  }
  if (conn.engine === "mongo") {
    const { introspectMongo } = await import("@/app/api/database/mongo/introspect");
    return introspectMongo(conn);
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

  // tables + views with row estimates and comments
  const tablesRes = await pool.query(
    `SELECT n.nspname AS schema, c.relname AS name,
            CASE c.relkind WHEN 'v' THEN 'view' WHEN 'm' THEN 'view' ELSE 'table' END AS kind,
            c.reltuples::bigint AS row_estimate,
            obj_description(c.oid, 'pg_class') AS comment
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind IN ('r', 'p', 'v', 'm') AND n.nspname = ANY($1)
     ORDER BY n.nspname, c.relname`,
    [schemaNames],
  );

  // columns (with enum values, comments, generated flag)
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

  // constraints: pk, fk, unique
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
     WHERE n.nspname = ANY($1) AND con.contype IN ('p', 'f', 'u', 'c')`,
    [schemaNames],
  );

  // Key columns only (ord <= indnkeyatts drops INCLUDE payload), in index
  // order. indexedColumns is derived from this below rather than queried
  // separately, so the two can't disagree.
  const indexRes = await pool.query(
    `SELECT n.nspname AS schema, rel.relname AS table,
            ic.relname AS name,
            idx.indisunique AS is_unique,
            idx.indisprimary AS is_primary,
            am.amname AS method,
            (idx.indpred IS NOT NULL) AS is_partial,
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

  // assemble
  const tableMap = new Map<string, TableInfo>();
  for (const t of tablesRes.rows) {
    tableMap.set(`${t.schema}.${t.name}`, {
      schema: t.schema,
      name: t.name,
      kind: t.kind,
      comment: t.comment,
      rowEstimate: Number(t.row_estimate),
      columns: [],
      primaryKey: [],
      foreignKeys: [],
      uniqueConstraints: [],
      checkConstraints: [],
      indexedColumns: [],
      indexes: [],
    });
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
      enumValues: c.enum_values ?? null,
      enumSchema: c.enum_values ? c.udt_schema : null,
      arrayElementEnumSchema: c.array_elem_enum_schema ?? null,
      maxLength: c.character_maximum_length,
      // Postgres has no unsigned integer types.
      numeric:
        c.numeric_precision == null
          ? null
          : { precision: c.numeric_precision, scale: c.numeric_scale, unsigned: false },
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
    });
  }
  for (const table of tableMap.values()) {
    table.indexedColumns = leadingIndexColumns(table.indexes);
  }

  const bySchema = new Map<string, SchemaCatalog>();
  for (const name of schemaNames) bySchema.set(name, { name, tables: [] });
  for (const t of tableMap.values()) bySchema.get(t.schema)?.tables.push(t);

  return {
    connectionId: conn.id,
    connectionName: conn.name,
    engine: conn.engine,
    database: conn.database,
    schemas: [...bySchema.values()].filter((s) => s.tables.length > 0),
    fetchedAt: new Date().toISOString(),
  };
}

// Recognize `CHECK (col IN ('a','b'))` (compiled by PG to `col = ANY (ARRAY[...])`)
// so the UI can render a select widget.
function parseCheck(name: string, definition: string, columns: string[]): CheckConstraintInfo {
  const result: CheckConstraintInfo = { name, expression: definition, inColumn: null, inValues: null };
  const m = definition.match(/\(?\(?(\w+)\)?(?:::\w+(?:\s+\w+)*)?\s*=\s*ANY\s*\(\s*(?:\()?ARRAY\[(.+?)\]/i);
  if (m && columns.length === 1) {
    const values = [...m[2].matchAll(/'((?:[^']|'')*)'/g)].map((v) => v[1].replace(/''/g, "'"));
    if (values.length > 0) {
      result.inColumn = columns[0];
      result.inValues = values;
    }
  }
  return result;
}
