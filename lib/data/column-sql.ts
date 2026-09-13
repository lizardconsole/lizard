import type { Dialect } from "@/app/api/database/driver";
import type { ColumnInfo } from "@/lib/types";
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
  return `(${assertSafeFragment(col.name)}) AS ${dialect.quoteIdent(col.name)}`;
}
