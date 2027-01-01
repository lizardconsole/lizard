import type { ColumnInfo, ConnectionCatalog, ConnectionConfig, SchemaTable } from "@/lib/types";
import { schemaTables } from "@/lib/introspect/catalog-index";
import { qualifiedName } from "@/lib/utils";
import { getClient } from "@/app/api/database";
import { getDialect } from "@/app/api/database/registry";
import { TEXT_UDTS } from "@/lib/introspect/heuristics";
import { quoteTableIdent, runReadOnlyQuery } from "./tools/safe-query";

const SQL_STRING = String.raw`'(?:[^'\\]|''|\\.)*'`;
const IDENT = String.raw`"?[A-Za-z_][\w$]*"?`;
const COMPARISON = new RegExp(String.raw`(?:${IDENT}\.)?(${IDENT})\s*(?:=|\bIN\s*\()\s*(${SQL_STRING}(?:\s*,\s*${SQL_STRING})*)`, "gi");
const STRING_LITERAL = new RegExp(SQL_STRING, "g");
const TABLE_REF = new RegExp(String.raw`\b(?:FROM|JOIN)\s+(${IDENT}(?:\.${IDENT})?)`, "gi");
const MAX_PROBES = 5;

interface LiteralComparison {
  column: string;
  literal: string;
}

interface ProbeRow {
  v: unknown;
}

function unquoteIdent(ident: string): string {
  return ident.replace(/^"|"$/g, "");
}

function literalText(literal: string): string {
  return literal.slice(1, -1).replaceAll("''", "'");
}

export function literalComparisons(sql: string): LiteralComparison[] {
  const found: LiteralComparison[] = [];
  for (const [, column, literals] of sql.matchAll(COMPARISON)) {
    if (!column || !literals) continue;
    for (const [literal] of literals.matchAll(STRING_LITERAL)) found.push({ column: unquoteIdent(column), literal });
  }
  return found;
}

function referencedTables(sql: string, conn: ConnectionCatalog): SchemaTable[] {
  const tables = new Map<string, SchemaTable>();
  for (const [, ref] of sql.matchAll(TABLE_REF)) {
    if (!ref) continue;
    const parts = ref.split(".").map(unquoteIdent);
    const name = parts.at(-1)!;
    const schema = parts.length > 1 ? parts[0] : undefined;
    for (const table of schemaTables(conn)) {
      if (table.name !== name || (schema && table.schema !== schema)) continue;
      tables.set(qualifiedName(table.schema, name), table);
    }
  }
  return [...tables.values()];
}

function textLike(column: ColumnInfo): boolean {
  return TEXT_UDTS.has(column.udtName) || !!column.enum?.values.length || /char|text/i.test(column.dataType);
}

function probeSql(conn: ConnectionConfig, table: SchemaTable, column: string, literal: string): string {
  const col = quoteTableIdent(conn.engine, column);
  const from = getDialect(conn.engine).tableRef(conn.name, table.schema, table.name);
  const asText = conn.engine === "mysql" ? `CAST(${col} AS CHAR)` : `${col}::text`;
  return `SELECT ${asText} AS v FROM ${from} WHERE LOWER(TRIM(${asText})) = LOWER(TRIM(${literal})) LIMIT 1`;
}

export async function explainEmptySqlResult(
  conn: ConnectionConfig,
  catalog: ConnectionCatalog,
  sql: string,
  signal: AbortSignal,
): Promise<string[]> {
  const comparisons = literalComparisons(sql);
  if (comparisons.length === 0) return [];
  const tables = referencedTables(sql, catalog);
  const probes = comparisons
    .flatMap(({ column, literal }) =>
      tables.flatMap((table) => {
        const info = table.columns.find((c) => c.name === column);
        return info && textLike(info) ? [{ table, column, literal }] : [];
      }),
    )
    .slice(0, MAX_PROBES);
  if (probes.length === 0) return [];

  const hints: string[] = [];
  const client = await getClient(conn, "read", "UTC", { signal });
  try {
    for (const { table, column, literal } of probes) {
      const res = await runReadOnlyQuery(client, conn.engine, probeSql(conn, table, column, literal), signal);
      const stored = (res.rows[0] as ProbeRow | undefined)?.v;
      const wanted = literalText(literal);
      if (typeof stored === "string" && stored !== wanted) {
        hints.push(`${table.name}.${column} stores ${JSON.stringify(stored)}, but the query compares it with ${JSON.stringify(wanted)}.`);
      }
    }
  } finally {
    client.release();
  }
  return hints;
}
