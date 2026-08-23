// Renders a table column reference for SQL generation — a real quoted
// identifier for a normal column, or a parenthesized raw expression for a
// virtual column (see ColumnInfo.virtual). Shared by every SELECT/WHERE/
// ORDER BY site in app/api/data/crud.ts and lib/data/filters.ts so none of
// them has to special-case virtual columns on its own.
import type { Dialect } from "@/app/api/database/driver";
import type { ColumnInfo, TableInfo } from "@/lib/types";
import { assertSafeFragment } from "@/lib/guard/expr-guard";

export function renderColumnRef(dialect: Dialect, col: ColumnInfo, tableAlias?: string): string {
  if (col.virtual) return `(${assertSafeFragment(col.name)})`;
  const ident = dialect.quoteIdent(col.name);
  return tableAlias ? `${tableAlias}.${ident}` : ident;
}

export function renderSelectItem(dialect: Dialect, col: ColumnInfo, tableAlias?: string): string {
  if (!col.virtual) {
    const ident = dialect.quoteIdent(col.name);
    return tableAlias ? `${tableAlias}.${ident}` : ident;
  }
  // col.name IS the raw expression here — without an explicit alias the
  // driver would hand back a driver-chosen name (?column?/col_0), breaking
  // every downstream row-keying assumption.
  return `(${assertSafeFragment(col.name)}) AS ${dialect.quoteIdent(col.name)}`;
}

export function columnRefByName(
  table: TableInfo,
  name: string,
  dialect: Dialect,
  tableAlias?: string,
): string | undefined {
  const col = table.columns.find((c) => c.name === name);
  return col && renderColumnRef(dialect, col, tableAlias);
}

export function selectItemRefByName(
  table: TableInfo,
  name: string,
  dialect: Dialect,
  tableAlias?: string,
): string | undefined {
  const col = table.columns.find((c) => c.name === name);
  return col && renderSelectItem(dialect, col, tableAlias);
}

export function columnIndex(table: TableInfo): Map<string, ColumnInfo> {
  return new Map(table.columns.map((c) => [c.name, c]));
}
