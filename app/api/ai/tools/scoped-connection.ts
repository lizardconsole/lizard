import { getConnection } from "@/lib/metadata/store";
import type { Catalog, ConnectionConfig } from "@/lib/types";
import { catalogIndex } from "@/lib/introspect/catalog-index";

// `catalog` is already scoped to whatever connections the caller was
// authorized to read for this request (see agent.ts's runPlanningAgent,
// which builds it from getCatalog({ scope })) — resolving via getConnection()
// alone would return *any* connection registered fleet-wide, letting a tool
// call reach a connection outside its authorized scope by naming/guessing it.
// Checking membership in the catalog's own index enforces the same boundary
// search_schema/describe_table/get_relations already get for free by only
// ever reading out of `catalog`. Throws rather than returning a sentinel —
// callers catch and surface `.message` as the tool's text result, same as
// every other error already returned to the model from these tools.
export function resolveScopedConnection(catalog: Catalog, connection: string): ConnectionConfig {
  if (!catalogIndex(catalog).byName.has(connection)) {
    throw new Error(`Connection "${connection}" is not in scope for this query.`);
  }
  const conn = getConnection(connection);
  if (!conn) {
    throw new Error(`Connection "${connection}" not found.`);
  }
  return conn;
}
