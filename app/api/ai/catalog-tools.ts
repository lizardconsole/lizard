// Pure, catalog-in/data-out helpers behind the planning agent's tools (see
// ./agent.ts). The catalog is already fetched/cached by
// lib/introspect/catalog.ts — these just slice it on demand instead of
// dumping every table's full column list into the prompt up front.
import type { Catalog, ColumnInfo, ConnectionCatalog, TableInfo } from "@/lib/types";
import { matchesGlob, vfkMatchesSource, vfkSummary } from "@/lib/introspect/virtual-fk";

function connectionNameResolver(catalog: Catalog): (id: string) => string {
  const byId = new Map(catalog.connections.map((c) => [c.connectionId, c.connectionName]));
  return (id) => byId.get(id) ?? id;
}

function inScope(name: string, scope?: string[]): boolean {
  return !scope || scope.length === 0 || scope.includes(name);
}

function formatColumn(c: ColumnInfo, t: TableInfo): string {
  const bits = [c.name, c.udtName];
  if (t.primaryKey.includes(c.name)) bits.push("pk");
  const fk = t.foreignKeys.find((f) => f.columns.length === 1 && f.columns[0] === c.name);
  if (fk) bits.push(`fk→${fk.referencedSchema}.${fk.referencedTable}.${fk.referencedColumns[0]}`);
  if (c.enumValues?.length) bits.push(`enum:${c.enumValues.join("|")}`);
  if (!c.nullable) bits.push("nn");
  return bits.join(" ");
}

// ---------- skeleton: names only, always sent up front ----------
// The "ls -R" equivalent — cheap enough to always include in full, so the
// model knows what exists and where to look before spending a tool call.

export function buildSkeleton(catalog: Catalog, scope?: string[]): string {
  const parts: string[] = [];
  for (const conn of catalog.connections) {
    if (!inScope(conn.connectionName, scope) || conn.error) continue;
    parts.push(`connection ${conn.connectionName} (${conn.engine} database "${conn.database}")`);
    for (const schema of conn.schemas) {
      for (const t of schema.tables) {
        const comment = t.comment ? ` — ${t.comment}` : "";
        parts.push(
          `  ${schema.name}.${t.name} (~${t.rowEstimate} rows${t.kind === "view" ? ", view" : ""})${comment}`,
        );
      }
    }
  }
  const resolveConnectionName = connectionNameResolver(catalog);
  for (const v of catalog.virtualFks) {
    if (!inScope(resolveConnectionName(v.fromConnection), scope) || !inScope(resolveConnectionName(v.toConnection), scope))
      continue;
    parts.push(
      `VIRTUAL FK: ${resolveConnectionName(v.fromConnection)}.${v.fromSchema}.${v.fromTable} → ${vfkSummary(v, resolveConnectionName)}`,
    );
  }
  return parts.join("\n");
}

// ---------- on-demand table detail ----------

function findTable(
  catalog: Catalog,
  connection: string,
  schema: string,
  table: string,
): { conn: ConnectionCatalog; table: TableInfo } | null {
  const conn = catalog.connections.find((c) => c.connectionName === connection);
  if (!conn) return null;
  const s = conn.schemas.find((s) => s.name === schema);
  const t = s?.tables.find((t) => t.name === table);
  if (!t) return null;
  return { conn, table: t };
}

export function describeTable(catalog: Catalog, connection: string, schema: string, table: string): string {
  const found = findTable(catalog, connection, schema, table);
  if (!found) return `No such table: ${connection}.${schema}.${table}`;
  const { table: t } = found;
  const cols = t.columns.map((c) => formatColumn(c, t)).join(", ");
  const comment = t.comment ? ` — ${t.comment}` : "";
  return `${connection}.${schema}.${t.name} (~${t.rowEstimate} rows${t.kind === "view" ? ", view" : ""})${comment}\ncolumns: ${cols}`;
}

// ---------- fleet-wide search ----------
// For questions phrased in business language ("revenue") that doesn't
// literally match a table/column name — a cheap first pass before
// describe_table narrows in on the right table.
//
// Returns plain text, not structured objects: this goes straight back into
// the model's context, and a JSON array of objects repeats every key name
// per hit for no benefit the model needs — a compact line per hit is the
// same information at a fraction of the tokens.

export function searchSchema(catalog: Catalog, query: string, scope?: string[], limit = 15): string {
  const q = query.trim().toLowerCase();
  if (!q) return "no matches";
  const hits: string[] = [];
  outer: for (const conn of catalog.connections) {
    if (!inScope(conn.connectionName, scope) || conn.error) continue;
    for (const schema of conn.schemas) {
      for (const t of schema.tables) {
        const matchedColumns = t.columns.filter((c) => c.name.toLowerCase().includes(q)).map((c) => c.name);
        const tableMatches = t.name.toLowerCase().includes(q) || (t.comment?.toLowerCase().includes(q) ?? false);
        if (matchedColumns.length === 0 && !tableMatches) continue;
        const cols = matchedColumns.length ? ` (cols: ${matchedColumns.join(", ")})` : "";
        hits.push(`${conn.connectionName}.${schema.name}.${t.name}${cols}`);
        if (hits.length >= limit) break outer;
      }
    }
  }
  return hits.length ? hits.join("\n") : "no matches";
}

// ---------- relations (real + virtual FKs) touching one table ----------
// Lets the model discover a related table it wasn't told about up front —
// e.g. chasing a virtual FK from orders into a customers table in another
// connection — then describe_table it in turn. Plain text for the same
// reason as searchSchema above.

export function getRelations(catalog: Catalog, connection: string, schema: string, table: string): string {
  const found = findTable(catalog, connection, schema, table);
  const resolveConnectionName = connectionNameResolver(catalog);
  const hits: string[] = [];
  if (found) {
    for (const fk of found.table.foreignKeys) {
      hits.push(
        `${connection}.${schema}.${table}.${fk.columns.join(",")} → ${fk.referencedSchema}.${fk.referencedTable}.${fk.referencedColumns.join(",")}`,
      );
    }
  }
  const connId = found?.conn.connectionId;
  for (const v of catalog.virtualFks) {
    if (connId && vfkMatchesSource(v, connId, schema, table)) {
      hits.push(`${connection}.${schema}.${table} → ${vfkSummary(v, resolveConnectionName)}`);
    } else if (connId && v.toConnection === connId && matchesGlob(v.toTable, table)) {
      hits.push(
        `${resolveConnectionName(v.fromConnection)}.${v.fromSchema}.${v.fromTable} → ${connection}.${schema}.${table} (via ${v.pairs.map((p) => `${p.from}=${p.to}`).join(", ")})`,
      );
    }
  }
  return hits.length ? hits.join("\n") : "no relations found";
}
