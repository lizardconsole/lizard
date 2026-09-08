import { getConnection } from "@/lib/metadata/store";
import type { Catalog, ConnectionConfig } from "@/lib/types";
import { catalogIndex } from "@/lib/introspect/catalog-index";
import type { OnDemandCatalog } from "@/lib/introspect/scope-expansion";

export async function resolveScopedConnection(
  catalog: Catalog | OnDemandCatalog,
  connection: string,
): Promise<ConnectionConfig> {
  if ("resolveScopedConnection" in catalog) {
    await catalog.ensureConnection(connection);
    return catalog.resolveScopedConnection(connection);
  }
  if (!catalogIndex(catalog).byName.has(connection)) {
    throw new Error(`Connection "${connection}" is not in scope for this query.`);
  }
  const conn = getConnection(connection);
  if (!conn || conn.disabled) {
    throw new Error(`Connection "${connection}" is disabled or not found.`);
  }
  return conn;
}
