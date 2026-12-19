import type { ConnectionConfig } from "@/lib/types";
import { getPool } from "@/app/api/database/postgres/pool";
import { listSchemaNames, onCatalogInvalidate } from "@/lib/introspect/catalog";
import { cacheNamespace } from "@/lib/cache";
import { createGlobal } from "@/lib/global";
import { NEVER_ABORTED } from "@/lib/timeout";

export interface TableNameEntry {
  schema: string;
  name: string;
  kind: "table" | "view";
}

interface TableNameRow {
  schema: string;
  name: string;
  kind: "table" | "view";
}

const TABLE_NAMES_TTL_MS = 60_000;

function tableNamesCache() {
  return cacheNamespace("table-names");
}

createGlobal("table-names.catalog-invalidate", () =>
  onCatalogInvalidate((connectionId) => {
    const store = tableNamesCache();
    void (connectionId ? store.delete(connectionId) : store.clear()).catch(() => {});
  }),
);

export async function listTableNames(conn: ConnectionConfig): Promise<TableNameEntry[]> {
  try {
    const stored = await tableNamesCache()
      .get<TableNameEntry[]>(conn.id)
      .catch(() => undefined);
    if (stored) return stored;
    const entries = await introspectNames(conn);
    await tableNamesCache()
      .set(conn.id, entries, TABLE_NAMES_TTL_MS)
      .catch(() => {});
    return entries;
  } catch {
    return [];
  }
}

async function introspectNames(conn: ConnectionConfig): Promise<TableNameEntry[]> {
  if (conn.engine === "mysql") return mysqlNames(conn);
  if (conn.engine === "mongo") return mongoNames(conn);
  if (conn.engine === "duckdb") return fileNames(conn);
  return postgresNames(conn);
}

async function fileNames(conn: ConnectionConfig): Promise<TableNameEntry[]> {
  const { introspectFile } = await import("@/app/api/database/duckdb/introspect");
  const catalog = await introspectFile(conn, { signal: NEVER_ABORTED });
  return catalog.schemas.flatMap((schema) => schema.tables.map((t) => ({ schema: schema.name, name: t.name, kind: t.kind })));
}

async function postgresNames(conn: ConnectionConfig): Promise<TableNameEntry[]> {
  const schemaNames = await listSchemaNames(conn);
  if (schemaNames.length === 0) return [];
  const pool = getPool(conn, "read");
  const res = await pool.query<TableNameRow>(
    `SELECT n.nspname AS schema, c.relname AS name,
            CASE c.relkind WHEN 'v' THEN 'view' WHEN 'm' THEN 'view' ELSE 'table' END AS kind
     FROM pg_class c
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind IN ('r', 'p', 'v', 'm') AND n.nspname = ANY($1)
       AND has_any_column_privilege(c.oid, 'SELECT')
     ORDER BY n.nspname, c.relname`,
    [schemaNames],
  );
  return res.rows.map((r) => ({ schema: r.schema, name: r.name, kind: r.kind }));
}

interface NameKindRow {
  name: string;
  kind: "table" | "view";
}

async function mysqlNames(conn: ConnectionConfig): Promise<TableNameEntry[]> {
  const { getMysqlPool } = await import("@/app/api/database/mysql/pool");
  const pool = getMysqlPool(conn, "read");
  const [rows] = await pool.query(
    `SELECT table_name AS name,
            CASE table_type WHEN 'VIEW' THEN 'view' ELSE 'table' END AS kind
     FROM information_schema.tables
     WHERE table_schema = ?
     ORDER BY table_name`,
    [conn.database],
  );
  return (rows as NameKindRow[]).map((r) => ({
    schema: conn.database,
    name: r.name,
    kind: r.kind,
  }));
}

async function mongoNames(conn: ConnectionConfig): Promise<TableNameEntry[]> {
  const { getMongoDb } = await import("@/app/api/database/mongo/client");
  const db = await getMongoDb(conn, "read");
  const colls = await db.listCollections({}, { nameOnly: false }).toArray();
  return colls
    .filter((c) => !String(c.name).startsWith("system."))
    .map((c) => ({
      schema: conn.database,
      name: c.name as string,
      kind: (c.type === "view" ? "view" : "table") as "table" | "view",
    }));
}
