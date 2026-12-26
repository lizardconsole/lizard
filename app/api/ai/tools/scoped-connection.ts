import { getConnection } from "@/lib/metadata/store";
import type { Catalog, ConnectionConfig } from "@/lib/types";
import { catalogIndex } from "@/lib/introspect/catalog-index";
import type { OnDemandCatalog } from "@/lib/introspect/scope-expansion";
import { findTable, type FoundTable } from "../catalog-text";
import { qualifiedName } from "@/lib/utils";

export async function resolveScopedConnection(catalog: Catalog | OnDemandCatalog, connection: string): Promise<ConnectionConfig> {
  if ("resolveScopedConnection" in catalog) return catalog.resolveScopedConnection(connection);
  if (!catalogIndex(catalog).byName.has(connection)) {
    throw new Error(`Connection "${connection}" is not in scope for this query.`);
  }
  const conn = await getConnection(connection);
  if (!conn || conn.disabled) {
    throw new Error(`Connection "${connection}" is disabled or not found.`);
  }
  return conn;
}

export async function resolveScopedTable(
  catalog: Catalog | OnDemandCatalog,
  connection: string,
  schema: string | null,
  table: string,
): Promise<FoundTable> {
  const found = "findTable" in catalog ? await catalog.findTable(connection, schema, table) : findTable(catalog, connection, schema, table);
  if (!found) throw new Error(`No such table: ${qualifiedName(connection, schema, table)}`);
  return found;
}

export function resolveScopedColumns(found: FoundTable, columns: string[]): string[] {
  const known = new Set(found.table.columns.map((c) => c.name));
  const unknown = columns.filter((c) => !known.has(c));
  if (unknown.length > 0) {
    throw new Error(`Unknown column(s) on ${qualifiedName(found.table.schema, found.table.name)}: ${unknown.join(", ")}`);
  }
  return columns;
}
