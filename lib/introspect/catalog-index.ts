import {
  FILE_CONNECTION_SCHEMA,
  sqlSchema,
  type Catalog,
  type ConnectionCatalog,
  type SchemaCatalog,
  type SchemaTable,
  type VirtualFk,
} from "@/lib/types";
import type { IncomingForeignKey } from "./foreign-keys";
import { NUL } from "@/lib/utils";

const SEP = NUL;

function tableKey(schema: string | null, table: string): string {
  return schema === null ? table : `${schema}${SEP}${table}`;
}

export interface ConnectionIndex {
  tables: Map<string, SchemaTable>;
  incomingFks: Map<string, IncomingForeignKey[]>;
}

const connectionIndexes = new WeakMap<ConnectionCatalog, ConnectionIndex>();

export function connectionIndex(conn: ConnectionCatalog): ConnectionIndex {
  const cached = connectionIndexes.get(conn);
  if (cached) return cached;

  const tables = new Map<string, SchemaTable>();
  const incomingFks = new Map<string, IncomingForeignKey[]>();
  for (const schema of conn.schemas) {
    for (const t of schema.tables) {
      tables.set(tableKey(schema.name, t.name), { ...t, schema: schema.name });
      for (const fk of t.foreignKeys) {
        if (fk.referencedSchema !== schema.name) continue;
        if (fk.referencedTable === t.name) continue;
        const key = tableKey(fk.referencedSchema, fk.referencedTable);
        const bucket = incomingFks.get(key);
        const entry = { fromTable: t.name, fk };
        if (bucket) bucket.push(entry);
        else incomingFks.set(key, [entry]);
      }
    }
  }

  const index: ConnectionIndex = { tables, incomingFks };
  connectionIndexes.set(conn, index);
  return index;
}

export function schemaTables(conn: ConnectionCatalog): SchemaTable[] {
  return [...connectionIndex(conn).tables.values()];
}

export function findSchemaIn(conn: ConnectionCatalog, schema: string | null): SchemaCatalog | undefined {
  return conn.schemas.find((s) => s.name === catalogSchemaName(conn, schema));
}

export function findTableIn(conn: ConnectionCatalog, schema: string | null, table: string): SchemaTable | undefined {
  return connectionIndex(conn).tables.get(tableKey(catalogSchemaName(conn, schema), table));
}

export function inScope(name: string, scope?: string[]): boolean {
  return !scope || scope.length === 0 || scope.includes(name);
}

function catalogSchemaName(conn: ConnectionCatalog, schema: string | null): string | null {
  if (conn.schemas.some((s) => s.name === null)) {
    return conn.engine === "duckdb" && schema === FILE_CONNECTION_SCHEMA ? null : schema;
  }
  return schema ?? sqlSchema(conn, null);
}

export function incomingFksFor(conn: ConnectionCatalog, schema: string | null, table: string): IncomingForeignKey[] {
  return connectionIndex(conn).incomingFks.get(tableKey(schema, table)) ?? [];
}

export interface CatalogIndex {
  byName: Map<string, ConnectionCatalog>;
  nameById: Map<string, string>;
  vfksByConnection: Map<string, VirtualFk[]>;
}

const catalogIndexes = new WeakMap<Catalog, CatalogIndex>();

export function catalogIndex(catalog: Catalog): CatalogIndex {
  const cached = catalogIndexes.get(catalog);
  if (cached) return cached;

  const byName = new Map<string, ConnectionCatalog>();
  const nameById = new Map<string, string>();
  for (const c of catalog.connections) {
    byName.set(c.connectionName, c);
    nameById.set(c.connectionId, c.connectionName);
    nameById.set(c.connectionName, c.connectionName);
  }

  const vfksByConnection = new Map<string, VirtualFk[]>();
  const attach = (connKey: string, v: VirtualFk) => {
    const bucket = vfksByConnection.get(connKey);
    if (bucket) {
      if (!bucket.includes(v)) bucket.push(v);
    } else {
      vfksByConnection.set(connKey, [v]);
    }
  };
  for (const v of catalog.virtualFks) {
    attach(v.fromConnection, v);
    const fromName = nameById.get(v.fromConnection);
    if (fromName) {
      attach(fromName, v);
      attach(fromName.toLowerCase(), v);
    }
    if (v.toConnection !== v.fromConnection) {
      attach(v.toConnection, v);
      const toName = nameById.get(v.toConnection);
      if (toName) {
        attach(toName, v);
        attach(toName.toLowerCase(), v);
      }
    }
  }

  const index: CatalogIndex = { byName, nameById, vfksByConnection };
  catalogIndexes.set(catalog, index);
  return index;
}
