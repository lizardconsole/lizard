// Lookup indexes over a Catalog, so the hot paths stop doing linear scans.
//
// A registry can hold thousands of connections and a connection tens of
// thousands of tables, and the naive shape of every lookup here is a
// `.find()` chain: scan connections by name, scan that connection's schemas,
// scan that schema's tables. One of those per describe_table/get_relations
// call, per planning run, per request. Same for "which FKs point at this
// table", which scanned every sibling table's every FK.
//
// Two levels, because they have very different lifetimes:
//
//   ConnectionCatalog  tables and incoming FKs. Expensive to build (O(all
//                      tables)) but the object identity is owned by the
//                      catalog cache, so a WeakMap keyed on it means the
//                      index is built once per *introspection* and reused by
//                      every request until that connection is re-introspected.
//   Catalog            connection-by-name/id and virtual FKs. Rebuilt per
//                      request (getCatalog returns a fresh wrapper each
//                      time), but it's only O(connections + virtual FKs).
//
// Both are WeakMap-keyed, so nothing here keeps a catalog alive past its
// eviction from the cache.
import type { Catalog, ConnectionCatalog, TableInfo, VirtualFk } from "@/lib/types";
import type { IncomingForeignKey } from "./foreign-keys";
import { NUL } from "@/lib/utils";

// NUL can't occur in an identifier from any of the engines, so it separates
// schema from table without the ambiguity a "." would carry.
const SEP = NUL;

function tableKey(schema: string, table: string): string {
  return `${schema}${SEP}${table}`;
}

export interface ConnectionIndex {
  /** schema+table → the table, replacing a schemas.find().tables.find() chain. */
  tables: Map<string, TableInfo>;
  /** schema+table → the FKs in other tables that reference it. */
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
        // Same-schema references only, matching incomingForeignKeys() — the
        // browse UI's relationship lists and this must agree on what counts.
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
