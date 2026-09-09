import type { Catalog, ConnectionCatalog, TableInfo, VirtualFk } from "@/lib/types";
import type { IncomingForeignKey } from "./foreign-keys";
import { NUL } from "@/lib/utils";

const SEP = NUL;

function tableKey(schema: string, table: string): string {
  return `${schema}${SEP}${table}`;
}

export interface ConnectionIndex {
  tables: Map<string, TableInfo>;
  incomingFks: Map<string, IncomingForeignKey[]>;
}

const connectionIndexes = new WeakMap<ConnectionCatalog, ConnectionIndex>();

export function connectionIndex(conn: ConnectionCatalog): ConnectionIndex {
  const cached = connectionIndexes.get(conn);
  if (cached) return cached;

  const tables = new Map<string, TableInfo>();
  const incomingFks = new Map<string, IncomingForeignKey[]>();
  for (const schema of conn.schemas) {
    for (const t of schema.tables) {
      tables.set(tableKey(schema.name, t.name), t);
      for (const fk of t.foreignKeys) {
        if (fk.referencedSchema !== schema.name) continue;
        if (fk.referencedTable === t.name) continue; // self-reference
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

export function findTableIn(conn: ConnectionCatalog, schema: string, table: string): TableInfo | undefined {
  return connectionIndex(conn).tables.get(tableKey(schema, table));
}

export function incomingFksFor(conn: ConnectionCatalog, schema: string, table: string): IncomingForeignKey[] {
  return connectionIndex(conn).incomingFks.get(tableKey(schema, table)) ?? [];
}

export interface CatalogIndex {
  byName: Map<string, ConnectionCatalog>;
  /** Virtual FKs store connection ids; display needs the name back. */
  nameById: Map<string, string>;
  /**
   * Connection id → every virtual FK touching it, from either end.
   *
   * Only the connection is indexed, not schema/table: those are globs
   * (see lib/introspect/virtual-fk.ts), which no exact-match index can
   * answer. Narrowing to one connection is still the difference between
   * scanning the fleet's whole virtual-FK list per lookup and scanning the
   * handful declared against the connection in hand.
   */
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
    byName.set(c.connectionName.toLowerCase(), c);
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
