import type { CatalogColumn, CatalogTable, ColumnOverride, DBEngine, TableInfo, TableOverride } from "@/lib/types";
import {
  effectiveKey,
  findUpdatedAtColumn,
  guessDisplayColumn,
  guessReadonly,
  guessRedacted,
  guessWidget,
  isArrayColumn,
  promoteColumns,
  resolveOptions,
  type Widget,
} from "./heuristics";
import { chosenKey } from "./overrides";

export function resolveCatalogTable(
  raw: TableInfo,
  engine: DBEngine,
  tableOverride: TableOverride | null,
  columnOverrides: ColumnOverride[],
): CatalogTable {
  const table = promoteColumns(raw, columnOverrides);
  const overrideFor = new Map(columnOverrides.map((o) => [o.column, o]));
  const hasRealKey = table.primaryKey.length > 0 || table.uniqueConstraints.length > 0;

  const columns = table.columns
    .toSorted((a, b) => (overrideFor.get(a.name)?.sortOrder ?? a.ordinal) - (overrideFor.get(b.name)?.sortOrder ?? b.ordinal))
    .map((col): CatalogColumn => {
      const o = overrideFor.get(col.name);
      let widget = (o?.widget as Widget | null) || (o?.options?.length ? "select" : guessWidget(table, col));
      if (engine === "mongo" && widget === "textarea") widget = "text";
      if (engine !== "mongo" && widget === "tag" && !isArrayColumn(col)) widget = "csv";
      return {
        name: col.name,
        dataType: col.dataType,
        udtName: col.udtName,
        nullable: col.nullable,
        numeric: col.numeric,
        hasDefault: col.default !== null || col.isGenerated,
        options: resolveOptions(table, col, o?.options),
        label: o?.label || null,
        widget,
        hidden: o?.hidden ?? false,
        hiddenInGrid: o?.hiddenInGrid ?? false,
        showOnCard: o?.showOnCard ?? false,
        readonly: o?.readonly ?? guessReadonly(table, col),
        redacted: o?.redacted ?? guessRedacted(col),
        help: o?.help ?? col.comment,
        required: !col.nullable && col.default === null && !col.isGenerated,
      };
    });

  return {
    name: table.name,
    kind: table.kind,
    comment: table.comment,
    rowEstimate: table.rowEstimate,
    sizeBytes: table.sizeBytes,
    columns,
    primaryKey: hasRealKey ? effectiveKey(table) : chosenKey(table, tableOverride),
    indexedColumns: table.indexedColumns,
    label: tableOverride?.label || null,
    hidden: tableOverride?.hidden ?? false,
    hasRealKey,
    displayColumn: tableOverride?.displayColumn || guessDisplayColumn(table),
    updatedAtColumn: findUpdatedAtColumn(table.columns),
    searchable: tableOverride?.searchable ?? true,
    tags: tableOverride?.tags ?? [],
  };
}
