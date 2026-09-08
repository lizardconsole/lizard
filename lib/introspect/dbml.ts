import { importer } from "@dbml/core";
import type { Catalog, ColumnInfo, ConnectionCatalog, TableInfo, VirtualFk } from "@/lib/types";
import { isRowEstimateKnown } from "@/lib/row-estimate";
import { selectOptions } from "./heuristics";

export const DBML_MEDIA_TYPE = "application/vnd.dbml";

interface DbmlField {
  name: string;
  type: { type_name: string };
  not_null: boolean;
  dbdefault?: { type: "expression"; value: string };
  note?: string;
}

interface DbmlIndex {
  name?: string;
  unique?: boolean;
  pk?: boolean;
  columns: { type: "column"; value: string }[];
}

interface DbmlEndpoint {
  tableName: string;
  schemaName: string;
  fieldNames: string[];
  relation: "1" | "*";
}

interface DbmlSchema {
  tables: { name: string; schemaName: string; note?: string }[];
  fields: Record<string, DbmlField[]>;
  indexes: Record<string, DbmlIndex[]>;
  checks: Record<string, never[]>;
  tableConstraints: Record<string, Record<string, { pk?: boolean; unique?: boolean }>>;
  refs: { name: string; endpoints: [DbmlEndpoint, DbmlEndpoint] }[];
  enums: never[];
}

const tableKey = (schema: string, table: string) => `${schema}.${table}`;

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function columnNote(column: ColumnInfo, table: TableInfo, danglingFk?: string): string | undefined {
  const bits: string[] = [];
  if (column.comment) bits.push(oneLine(column.comment));
  const values = selectOptions(table, column);
  if (values?.length) bits.push(`enum: ${values.join(" | ")}`);
  if (column.isGenerated) bits.push("generated");
  if (danglingFk) bits.push(danglingFk);
  return bits.length ? bits.join(" — ") : undefined;
}

function tableNote(table: TableInfo): string | undefined {
  const bits: string[] = [];
  if (table.comment) bits.push(oneLine(table.comment));
  if (table.kind === "view") bits.push("view");
  bits.push(isRowEstimateKnown(table.rowEstimate) ? `~${table.rowEstimate} rows` : "row count unknown");
  for (const check of table.checkConstraints ?? []) {
    if (!check.inColumn && check.expression) {
      bits.push(`check: ${oneLine(check.expression)}`);
    }
  }
  return bits.join(" — ");
}

function toDbmlSchema(tables: TableInfo[]): DbmlSchema {
  const schema: DbmlSchema = {
    tables: [],
    fields: {},
    indexes: {},
    checks: {},
    tableConstraints: {},
    refs: [],
    enums: [],
  };
  const present = new Set(tables.map((t) => tableKey(t.schema, t.name)));

  for (const table of tables) {
    const id = tableKey(table.schema, table.name);
    const outOfScopeFks = new Map<string, string>();
    const unexpressible: string[] = [];
    for (const fk of table.foreignKeys) {
      if (present.has(tableKey(fk.referencedSchema, fk.referencedTable))) continue;
      const target = `${fk.referencedSchema}.${fk.referencedTable}.${fk.referencedColumns.join(",")}`;
      if (fk.columns.length === 1) outOfScopeFks.set(fk.columns[0], `fk → ${target}`);
      else unexpressible.push(`fk (${fk.columns.join(", ")}) → ${target}`);
    }

    schema.tables.push({
      name: table.name,
      schemaName: table.schema,
      note: [tableNote(table), ...unexpressible].filter(Boolean).join(" — "),
    });
    schema.fields[id] = table.columns.map((column) => ({
      name: column.name,
      type: { type_name: column.udtName || column.dataType },
      not_null: !column.nullable,
      dbdefault: column.default ? { type: "expression" as const, value: column.default } : undefined,
      note: columnNote(column, table, outOfScopeFks.get(column.name)),
    }));

    const constraints: Record<string, { pk?: boolean; unique?: boolean }> = {};
    if (table.primaryKey.length === 1) {
      constraints[table.primaryKey[0]] = { pk: true };
    }
    for (const unique of table.uniqueConstraints) {
      if (unique.length === 1) constraints[unique[0]] = { ...constraints[unique[0]], unique: true };
    }
    schema.tableConstraints[id] = constraints;

    const columnNames = new Set(table.columns.map((c) => c.name));
    const indexes: DbmlIndex[] = [];

    if (table.primaryKey.length > 1 && table.primaryKey.every((c) => columnNames.has(c))) {
      indexes.push({
        name: `${table.name}_pk`,
        pk: true,
        columns: table.primaryKey.map((value) => ({ type: "column" as const, value })),
      });
    }

    for (const unique of table.uniqueConstraints) {
      if (unique.length > 1 && unique.every((c) => columnNames.has(c))) {
        indexes.push({
          name: `${table.name}_${unique.join("_")}_unique`,
          unique: true,
          columns: unique.map((value) => ({ type: "column" as const, value })),
        });
      }
    }

    for (const index of table.indexes) {
      if (!index.primary && index.columns.length > 0 && index.columns.every((c) => columnNames.has(c))) {
        indexes.push({
          name: index.name,
          unique: index.unique,
          columns: index.columns.map((value) => ({ type: "column" as const, value })),
        });
      }
    }
    schema.indexes[id] = indexes;

    for (const fk of table.foreignKeys) {
      if (!present.has(tableKey(fk.referencedSchema, fk.referencedTable))) continue;
      schema.refs.push({
        name: fk.constraintName,
        endpoints: [
          { tableName: table.name, schemaName: table.schema, fieldNames: fk.columns, relation: "*" },
          {
            tableName: fk.referencedTable,
            schemaName: fk.referencedSchema,
            fieldNames: fk.referencedColumns,
            relation: "1",
          },
        ],
      });
    }
  }
  return schema;
}

export function estimateDbmlChars(tables: TableInfo[]): number {
  let total = 0;
  for (const table of tables) {
    total += table.schema.length + table.name.length + 24;
    total += (table.comment?.length ?? 0) + 24;
    for (const column of table.columns) {
      total += column.name.length + (column.udtName || column.dataType).length + (column.comment?.length ?? 0) + 24;
    }
    total += table.indexes.length * 40;
    total += table.foreignKeys.length * 70;
  }
  return total;
}

export function tablesToDbml(tables: TableInfo[]): string {
  const withColumns = tables.filter((t) => t.columns.length > 0);
  if (withColumns.length === 0) return "";
  return String(importer.generateDbml(toDbmlSchema(withColumns))).trim();
}

export function connectionToDbml(conn: ConnectionCatalog, tables?: TableInfo[]): string {
  const header = `// connection "${conn.connectionName}" — ${conn.engine} database "${conn.database}"`;
  const body = tablesToDbml(tables ?? conn.schemas.flatMap((s) => s.tables));
  return body ? `${header}\n${body}` : `${header}\n// no readable tables`;
}

export interface VirtualRefOptions {
  resolveConnectionName: (id: string) => string;
  inScope: (connectionName: string) => boolean;
}

export function virtualFksToDbml(
  virtualFks: VirtualFk[],
  { resolveConnectionName, inScope }: VirtualRefOptions,
): string {
  const blocks: string[] = [];
  for (const vfk of virtualFks) {
    const from = resolveConnectionName(vfk.fromConnection);
    const to = resolveConnectionName(vfk.toConnection);
    if (!inScope(from) || !inScope(to)) continue;

    const pairs = vfk.pairs.map((p) => `${p.from} = ${p.to}`).join(" AND ");
    const extras = [
      vfk.label ? `labelled "${oneLine(vfk.label)}"` : null,
      vfk.constants.length
        ? `also require ${vfk.constants
            .map((c) => `${c.side === "source" ? vfk.fromTable : vfk.toTable}.${c.toColumn} = '${c.value}'`)
            .join(" AND ")}`
        : null,
      vfk.joinHint ? `hint: ${oneLine(vfk.joinHint)}` : null,
    ].filter(Boolean);

    const lines = [
      `// VIRTUAL RELATIONSHIP — declared in Lizard, no foreign key exists in the database`,
      `// join ${from}.${vfk.fromSchema}.${vfk.fromTable} to ${to}.${vfk.toSchema}.${vfk.toTable} on ${pairs}`,
    ];
    if (extras.length) lines.push(`// ${extras.join("; ")}`);
    if (from === to && vfk.pairs.length === 1) {
      const [pair] = vfk.pairs;
      lines.push(
        `Ref: "${vfk.fromSchema}"."${vfk.fromTable}"."${pair.from}" > "${vfk.toSchema}"."${vfk.toTable}"."${pair.to}"`,
      );
    }
    blocks.push(lines.join("\n"));
  }
  return blocks.join("\n\n");
}

export interface CatalogDbmlOptions {
  scope?: string[];
  resolveConnectionName: (id: string) => string;
}

export function catalogToDbml(catalog: Catalog, { scope, resolveConnectionName }: CatalogDbmlOptions): string {
  const inScope = (name: string) => !scope || scope.length === 0 || scope.includes(name);
  const blocks = catalog.connections
    .filter((conn) => inScope(conn.connectionName) && !conn.error)
    .map((conn) => connectionToDbml(conn));
  const virtual = virtualFksToDbml(catalog.virtualFks, { resolveConnectionName, inScope });
  if (virtual) blocks.push(virtual);
  return blocks.join("\n\n");
}
