import type {
  ColumnEnum,
  ColumnInfo,
  ColumnOptionEntry,
  ColumnOverride,
  ConnectionCatalog,
  TableInfo,
  TableOverride,
} from "@/lib/types";
import { listColumnOverridesForConnection, listTableOverridesForConnection } from "@/lib/metadata/store";
import { qualifiedName } from "@/lib/utils";
import { optionLabel, optionValue } from "./heuristics";
import { notes } from "./notes";
import { chosenKey, resolveColumnOverrides, resolveTableOverride } from "./overrides";
import { isPattern } from "./virtual-fk";

interface OverrideTarget {
  schema: string | null;
  table: string;
}

function overridesByTable<T extends OverrideTarget>(overrides: T[]): (schema: string | null, table: string) => T[] {
  const patterns = overrides.filter((o) => isPattern(o.schema) || isPattern(o.table));
  const exact = Map.groupBy(overrides, (o) => qualifiedName(o.schema, o.table));
  return function overridesFor(schema, table) {
    return [...(exact.get(qualifiedName(schema, table)) ?? []), ...patterns];
  };
}

function withDescription(comment: string | null, description: string | null | undefined): string | null {
  if (!description) return comment;
  if (!comment || comment === description) return description;
  return `${description} — ${comment}`;
}

function annotatedTable(table: TableInfo, tableOverride: TableOverride | null, columnOverrides: ColumnOverride[]): TableInfo {
  const described = describedTable(table, tableOverride, columnOverrides);
  const overrideByColumn = new Map(columnOverrides.map((o) => [o.column, o]));
  const chosen = chosenKey(table, tableOverride);
  return {
    ...described,
    primaryKey: chosen.length ? chosen : table.primaryKey,
    comment: notes(described.comment, notes.label(tableOverride?.label), notes.tags(tableOverride?.tags)),
    columns: described.columns.map((c) => {
      const o = overrideByColumn.get(c.name);
      const comment = notes(c.comment, notes.label(o?.label), notes.widget(c, o?.widget), notes.options(table, c, o?.options));
      return { ...c, comment, enum: labelledEnum(c, o?.options) };
    }),
  };
}

function labelledEnum(column: ColumnInfo, options: ColumnOptionEntry[] | null | undefined): ColumnEnum | null {
  if (!column.enum || !options) return column.enum;
  const labels: Record<string, string> = {};
  for (const option of options) {
    const label = optionLabel(option);
    if (label) labels[optionValue(option)] = label;
  }
  return { ...column.enum, labels };
}

function describedTable(table: TableInfo, tableOverride: TableOverride | null, columnOverrides: ColumnOverride[]): TableInfo {
  const helpByColumn = new Map(columnOverrides.filter((o) => o.help).map((o) => [o.column, o.help]));
  if (!tableOverride?.note && helpByColumn.size === 0) return table;
  return {
    ...table,
    comment: withDescription(table.comment, tableOverride?.note),
    columns: table.columns.map((c) => ({ ...c, comment: withDescription(c.comment, helpByColumn.get(c.name)) })),
  };
}

type ApplyOverrides = (table: TableInfo, tableOverride: TableOverride | null, columnOverrides: ColumnOverride[]) => TableInfo;

async function applyOverrides(catalog: ConnectionCatalog, apply: ApplyOverrides): Promise<ConnectionCatalog> {
  const id = catalog.connectionId;
  const [tables, columns] = await Promise.all([listTableOverridesForConnection(id), listColumnOverridesForConnection(id)]);
  const tableOverridesFor = overridesByTable(tables);
  const columnOverridesFor = overridesByTable(columns);
  return {
    ...catalog,
    schemas: catalog.schemas.map(({ name, tables }) => ({
      name,
      tables: tables.map((t) =>
        apply(
          t,
          resolveTableOverride(tableOverridesFor(name, t.name), id, name, t.name),
          resolveColumnOverrides(columnOverridesFor(name, t.name), id, name, t.name),
        ),
      ),
    })),
  };
}

export function withDescriptions(catalog: ConnectionCatalog): Promise<ConnectionCatalog> {
  return applyOverrides(catalog, describedTable);
}

export function withAnnotations(catalog: ConnectionCatalog): Promise<ConnectionCatalog> {
  return applyOverrides(catalog, annotatedTable);
}
