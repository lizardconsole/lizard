import type { Catalog, ColumnInfo, ConnectionCatalog, TableInfo } from "@/lib/types";
import { isRowEstimateKnown } from "@/lib/row-estimate";
import { selectOptions } from "@/lib/introspect/heuristics";
import { catalogIndex, findTableIn } from "@/lib/introspect/catalog-index";
import { getConnection } from "@/lib/metadata/store";

export function inScope(name: string, scope?: string[]): boolean {
  return !scope || scope.length === 0 || scope.includes(name);
}

export function assertScopeIntrospectable(catalog: Catalog, scope?: string[]): void {
  const inScopeConnections = catalog.connections.filter(
    (c) => inScope(c.connectionName, scope) || (scope && inScope(c.connectionId, scope)),
  );
  if (inScopeConnections.length === 0) {
    if (!scope?.length) return;
    throw new Error(
      `Couldn't read the schema for ${scope.join(", ")} — the connection is disabled or no longer exists.`,
    );
  }
  const broken = inScopeConnections.filter((c) => c.error);
  if (broken.length < inScopeConnections.length) return;
  const names = broken.map((c) => c.connectionName).join(", ");
  throw new Error(`Couldn't read the schema for ${names}: ${broken[0].error}`);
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

export function connectionNameResolver(catalog: Catalog): (id: string) => string {
  const { nameById } = catalogIndex(catalog);
  return (id) => nameById.get(id) ?? getConnection(id)?.name ?? id;
}

/** `public.orders (~12000 rows, view) — comment`, without the connection prefix. */
export function tableHeader(t: TableInfo, qualifier = ""): string {
  const comment = t.comment ? ` — ${t.comment}` : "";
  const rows = isRowEstimateKnown(t.rowEstimate) ? `~${t.rowEstimate} rows` : "row count unknown";
  return `${qualifier}${t.schema}.${t.name} (${rows}${t.kind === "view" ? ", view" : ""})${comment}`;
}

export function formatColumn(c: ColumnInfo, t: TableInfo, widget?: string | null): string {
  const bits = [c.name, c.udtName];
  if (t.primaryKey.includes(c.name)) bits.push("pk");
  else if (t.indexedColumns.includes(c.name)) bits.push("idx");
  const fk = t.foreignKeys.find((f) => f.columns.length === 1 && f.columns[0] === c.name);
  if (fk) bits.push(`fk→${fk.referencedSchema}.${fk.referencedTable}.${fk.referencedColumns[0]}`);
  // Covers native enums AND check-constraint value lists (e.g. status IN
  // ('active','inactive')), not just native enums.
  const values = selectOptions(t, c);
  if (values?.length) bits.push(`enum:${values.join("|")}`);
  if (!c.nullable) bits.push("nn");
  if (widget) bits.push(`widget:${widget}`);
  return bits.join(" ");
}

/** Every in-scope, non-errored connection, with its tables flattened out. */
export function* scopedTables(catalog: Catalog, scope?: string[]): Generator<FoundTable> {
  for (const conn of catalog.connections) {
    if (!inScope(conn.connectionName, scope) || conn.error) continue;
    for (const schema of conn.schemas) {
      for (const table of schema.tables) yield { conn, table };
    }
  }
}
