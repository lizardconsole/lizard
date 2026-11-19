import type { Catalog, ConnectionCatalog } from "@/lib/types";
import { catalogIndex } from "@/lib/introspect/catalog-index";
import type { OnDemandCatalog } from "@/lib/introspect/scope-expansion";

export function mongoScopeConnection(catalog: Catalog, scope: string[] | undefined): ConnectionCatalog | null {
  if (!scope || scope.length !== 1) return null;
  const [only] = scope;
  const conn = only ? catalogIndex(catalog).byName.get(only) : undefined;
  return conn && !conn.error && conn.engine === "mongo" ? conn : null;
}

export function isMongoScope(catalog: Catalog | OnDemandCatalog): boolean {
  if ("initialScope" in catalog) return mongoScopeConnection(catalog.catalog, catalog.initialScope) !== null;
  const [only, ...rest] = catalog.connections;
  return !!only && rest.length === 0 && mongoScopeConnection(catalog, [only.connectionName]) !== null;
}
