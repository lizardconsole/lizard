import type { ConnectionConfig } from "@/lib/types";
import { getPool } from "@/app/api/database/postgres/pool";
import { listSchemaNames } from "@/lib/introspect/catalog";

export interface TableNameEntry {
  schema: string;
  name: string;
  kind: "table" | "view";
}

interface TableNameCacheEntry {
  entries: TableNameEntry[];
  at: number;
}

const CACHE_TTL_MS = 60_000;
const cache = new Map<string, TableNameCacheEntry>();

interface TableNameRow {
  schema: string;
  name: string;
  kind: "table" | "view";
}

export function invalidateTableNames(connectionId?: string): void {
  if (connectionId) cache.delete(connectionId);
  else cache.clear();
}

export async function listTableNames(conn: ConnectionConfig): Promise<TableNameEntry[]> {
  const cached = cache.get(conn.id);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.entries;
  try {
    const entries = await introspectNames(conn);
    cache.set(conn.id, { entries, at: Date.now() });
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
  const catalog = await introspectFile(conn);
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
