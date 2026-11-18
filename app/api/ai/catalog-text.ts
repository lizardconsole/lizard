import type { Catalog, ConnectionCatalog, TableInfo } from "@/lib/types";
import { catalogIndex, findTableIn } from "@/lib/introspect/catalog-index";
import { listConnections } from "@/lib/metadata/store";

export function inScope(name: string, scope?: string[]): boolean {
  return !scope || scope.length === 0 || scope.includes(name);
}

export function assertScopeIntrospectable(catalog: Catalog, scope?: string[]): void {
  const inScopeConnections = catalog.connections.filter(
    (c) => inScope(c.connectionName, scope) || (scope && inScope(c.connectionId, scope)),
  );
  if (inScopeConnections.length === 0) {
    if (!scope?.length) return;
    throw new Error(`Couldn't read the schema for ${scope.join(", ")} — the connection is disabled or no longer exists.`);
  }
  const broken = inScopeConnections.filter((c) => c.error);
  if (broken.length < inScopeConnections.length) return;
  const names = broken.map((c) => c.connectionName).join(", ");
  throw new Error(`Couldn't read the schema for ${names}: ${broken[0]?.error ?? "unknown error"}`);
}

export function filterCatalogSchemas(catalog: Catalog, scope: string[], schemas?: string[]): Catalog {
  if (!schemas || schemas.length === 0 || scope.length !== 1) return catalog;
  const [connectionName] = scope;
  return {
    ...catalog,
    connections: catalog.connections.map((c) =>
      c.connectionName === connectionName ? { ...c, schemas: c.schemas.filter((s) => schemas.includes(s.name)) } : c,
    ),
  };
}

export interface FoundTable {
  conn: ConnectionCatalog;
  table: TableInfo;
}

export function findTable(catalog: Catalog, connection: string, schema: string, table: string): FoundTable | null {
  const conn = catalogIndex(catalog).byName.get(connection);
  if (!conn) return null;
  const t = findTableIn(conn, schema, table);
  return t ? { conn, table: t } : null;
}

export function catalogConnectionNameResolver(catalog: Catalog): (id: string) => string {
  const { nameById } = catalogIndex(catalog);
  return (id) => nameById.get(id) ?? id;
}

export async function connectionNameResolver(catalog: Catalog): Promise<(id: string) => string> {
  const { nameById } = catalogIndex(catalog);
  const allById = new Map((await listConnections()).map((c) => [c.id, c.name]));
  return (id) => nameById.get(id) ?? allById.get(id) ?? id;
}

export function* scopedTables(catalog: Catalog, scope?: string[]): Generator<FoundTable> {
  for (const conn of catalog.connections) {
    if (!inScope(conn.connectionName, scope) || conn.error) continue;
    for (const schema of conn.schemas) {
      for (const table of schema.tables) yield { conn, table };
    }
  }
}
