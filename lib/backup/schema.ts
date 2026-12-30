import { DIALECT, statement } from "@/lib/metadata";
import { ident } from "@/lib/database/query";

export const MANIFEST_TABLE = "$manifest";

const EXCLUDED_TABLES = new Set([
  "sessions",
  "app_keys",
  "kysely_migration",
  "kysely_migration_lock",
  "schema_migrations",
  "user_prefs",
  "user_conn_prefs",
  "user_table_prefs",
  "user_column_prefs",
]);
const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

interface NameRow {
  name: string;
}

interface ForeignKeyRow {
  child: string;
  parent: string;
}

interface ParentRow {
  table: string;
}

export function isSafeIdentifier(name: string): boolean {
  return IDENTIFIER.test(name);
}

async function discoverTables(): Promise<string[]> {
  const rows =
    DIALECT === "postgres"
      ? await statement(
          "SELECT table_name AS name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'",
        ).all<NameRow>()
      : await statement("SELECT name FROM sqlite_master WHERE type = 'table' AND substr(name, 1, 7) <> 'sqlite_'").all<NameRow>();
  return rows.map((r) => r.name).filter((name) => !EXCLUDED_TABLES.has(name) && isSafeIdentifier(name));
}

async function discoverForeignKeys(tables: string[]): Promise<ForeignKeyRow[]> {
  if (DIALECT === "postgres") {
    return statement(
      `SELECT child.relname AS child, parent.relname AS parent
         FROM pg_constraint c
         JOIN pg_class child ON child.oid = c.conrelid
         JOIN pg_class parent ON parent.oid = c.confrelid
        WHERE c.contype = 'f' AND c.connamespace = current_schema()::regnamespace`,
    ).all<ForeignKeyRow>();
  }
  const edges: ForeignKeyRow[] = [];
  for (const child of tables) {
    const parents = await statement(`PRAGMA foreign_key_list(${ident(child, "postgres")})`).all<ParentRow>();
    for (const { table: parent } of parents) edges.push({ child, parent });
  }
  return edges;
}

interface ColumnRow extends NameRow {
  column: string;
}

export async function listTableColumns(tables: string[]): Promise<Map<string, Set<string>>> {
  const columns = new Map<string, Set<string>>(tables.map((t) => [t, new Set()]));
  if (DIALECT === "postgres") {
    const rows = await statement(
      'SELECT table_name AS name, column_name AS "column" FROM information_schema.columns WHERE table_schema = current_schema()',
    ).all<ColumnRow>();
    for (const { name, column } of rows) columns.get(name)?.add(column);
    return columns;
  }
  for (const table of tables) {
    const rows = await statement(`PRAGMA table_info(${ident(table, "postgres")})`).all<NameRow>();
    for (const { name } of rows) columns.get(table)?.add(name);
  }
  return columns;
}

export async function listBackupTables(): Promise<string[]> {
  const tables = (await discoverTables()).sort();
  const known = new Set(tables);
  const parentsOf = new Map<string, Set<string>>(tables.map((t) => [t, new Set()]));
  for (const { child, parent } of await discoverForeignKeys(tables)) {
    if (child !== parent && known.has(child) && known.has(parent)) parentsOf.get(child)!.add(parent);
  }
  const ordered: string[] = [];
  const placed = new Set<string>();
  let remaining = tables;
  while (remaining.length > 0) {
    const ready = remaining.filter((t) => [...parentsOf.get(t)!].every((p) => placed.has(p)));
    const next = ready.length > 0 ? ready : remaining.slice(0, 1);
    for (const t of next) {
      ordered.push(t);
      placed.add(t);
    }
    remaining = remaining.filter((t) => !placed.has(t));
  }
  return ordered;
}

export async function resetIdentitySequences(): Promise<void> {
  if (DIALECT !== "postgres") return;
  const columns = await statement(
    "SELECT table_name AS name, column_name AS \"column\" FROM information_schema.columns WHERE table_schema = current_schema() AND is_identity = 'YES'",
  ).all<NameRow & { column: string }>();
  for (const { name, column } of columns) {
    if (!isSafeIdentifier(name) || !isSafeIdentifier(column)) continue;
    const table = ident(name, "postgres");
    const col = ident(column, "postgres");
    await statement(
      `SELECT setval(pg_get_serial_sequence('${table}', '${column}'), COALESCE((SELECT MAX(${col}) FROM ${table}), 1), (SELECT COUNT(*) > 0 FROM ${table}))`,
    ).get();
  }
}
