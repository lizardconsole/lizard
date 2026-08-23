// Renders a table column reference for SQL generation — a real quoted
// identifier for a normal column, or a parenthesized raw expression for a
// virtual column (see ColumnInfo.virtual). lib/data/table.ts's Column class
// implements this same logic against its own bound dialect; this free-function
// form is for lib/data/filters.ts, which only ever has a plain ColumnInfo.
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
  // col.name IS the raw expression here — without an explicit alias the
  // driver would hand back a driver-chosen name (?column?/col_0), breaking
  // every downstream row-keying assumption.
  return `(${assertSafeFragment(col.name)}) AS ${dialect.quoteIdent(col.name)}`;
}

