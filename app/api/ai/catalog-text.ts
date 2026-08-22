// Shared catalog→text helpers for everything the model reads: the schema
// skeleton in the system prompt (./skeleton.ts) and the exploration tools'
// results (./tools/*). Previously each of those carried its own copy of
// inScope/findTable/connectionNameResolver and its own column formatting,
// which meant describe_table's output and the skeleton's could drift into
// describing the same table two different ways.
//
// Everything here renders plain text rather than structured objects: it all
// goes straight into the model's context, where a JSON array of objects
// would repeat every key name per row for no benefit the model needs.
import type { Catalog, ColumnInfo, ConnectionCatalog, TableInfo } from "@/lib/types";
import { isRowEstimateKnown } from "@/lib/row-estimate";
import { selectOptions } from "@/lib/introspect/heuristics";
import { catalogIndex, findTableIn } from "@/lib/introspect/catalog-index";

/**
 * An empty/absent scope means "the whole fleet" — see getCatalog's own `scope`.
 *
 * Linear in the scope, not the catalog: a scope is a handful of names the
 * user picked in the UI, so the array scan is cheaper than building a Set.
 */
export function inScope(name: string, scope?: string[]): boolean {
  return !scope || scope.length === 0 || scope.includes(name);
}

/**
 * Narrows one connection's schemas to `schemas` (by name); `catalog`
 * unchanged if `schemas`/`scope` don't pin exactly one connection. Applied
 * once in agent.ts's runPlanningAgent, after getCatalog() rather than
 * inside it — that cache is keyed per connection id and shared across
 * callers who may want different subsets.
 */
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

// Both hops go through indexes (../../lib/introspect/catalog-index.ts) rather
// than .find() chains — this runs once per describe_table/get_relations call
// against a catalog that can hold thousands of connections and tens of
// thousands of tables.
export function findTable(catalog: Catalog, connection: string, schema: string, table: string): FoundTable | null {
  const conn = catalogIndex(catalog).byName.get(connection);
  if (!conn) return null;
  const t = findTableIn(conn, schema, table);
  return t ? { conn, table: t } : null;
}

// Virtual FKs store the connection's stable id, not its (renameable) display
// name — resolving one back for display needs the catalog, so it lives here
// rather than in lib/introspect/virtual-fk.ts (pure, no catalog).
export function connectionNameResolver(catalog: Catalog): (id: string) => string {
  const { nameById } = catalogIndex(catalog);
  return (id) => nameById.get(id) ?? id;
}

/** `public.orders (~12000 rows, view) — comment`, without the connection prefix. */
export function tableHeader(t: TableInfo, qualifier = ""): string {
  const comment = t.comment ? ` — ${t.comment}` : "";
  const rows = isRowEstimateKnown(t.rowEstimate) ? `~${t.rowEstimate} rows` : "row count unknown";
  return `${qualifier}${t.schema}.${t.name} (${rows}${t.kind === "view" ? ", view" : ""})${comment}`;
}

/**
 * One column as `name type [pk] [fk→ref] [enum:a|b] [nn] [widget:x]`.
 *
 * The fk→ tag is what makes joins discoverable without a get_relations call:
 * both sides of a real FK carry the reference, so seeing either table's
 * columns is enough to write the join.
 */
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
