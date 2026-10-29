import { GuardError } from "@/lib/guard/guard-error";

export interface TableReference {
  catalog: string;
  schema: string;
  table: string;
}

export interface QueryReferences {
  tables: TableReference[];
  functions: string[];
}

interface AstNode {
  type?: unknown;
  class?: unknown;
  catalog_name?: unknown;
  schema_name?: unknown;
  table_name?: unknown;
  function_name?: unknown;
}

const BLOCKED_FUNCTION =
  /^(read_|parquet_|iceberg_|delta_|glob$|sniff_csv$|getenv$|query$|query_table$|duckdb_secrets$|duckdb_extensions$)|_(scan|query|execute|attach)$/;

const SYSTEM_DATABASES = new Set(["system", "temp"]);

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function collectReferences(ast: unknown): QueryReferences {
  const tables: TableReference[] = [];
  const functions = new Set<string>();
  function visit(node: unknown): void {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node !== "object") return;
    const n = node as AstNode;
    if (n.type === "BASE_TABLE") {
      tables.push({ catalog: text(n.catalog_name), schema: text(n.schema_name), table: text(n.table_name) });
    }
    if ((n.type === "TABLE_FUNCTION" || n.class === "FUNCTION") && text(n.function_name)) {
      functions.add(text(n.function_name).toLowerCase());
    }
    Object.values(node).forEach(visit);
  }
  visit(ast);
  return { tables, functions: [...functions] };
}

export function assertServerQueryAllowed(refs: QueryReferences, connections: string[], serverDatabases: string[]): void {
  const allowed = new Set(connections.map((name) => name.toLowerCase()));
  const others = new Set(
    serverDatabases.map((name) => name.toLowerCase()).filter((name) => !allowed.has(name) && !SYSTEM_DATABASES.has(name)),
  );
  for (const { catalog, schema, table } of refs.tables) {
    if (catalog && !allowed.has(catalog.toLowerCase())) {
      throw new GuardError(
        `"${catalog}" is not one of this query's connections — add it to the scope to use ${catalog}.${schema}.${table}`,
      );
    }
    if (!catalog && schema && others.has(schema.toLowerCase())) {
      throw new GuardError(`"${schema}" is not one of this query's connections — add it to the scope to use ${schema}.${table}`);
    }
  }
  const blocked = refs.functions.find((name) => BLOCKED_FUNCTION.test(name));
  if (blocked) throw new GuardError(`${blocked}() is not allowed on the DuckDB server`);
}
