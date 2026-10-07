import { importer } from "@dbml/core";
import type { Catalog, ColumnInfo, ConnectionCatalog, TableInfo, VirtualFk } from "@/lib/types";
import { isRowEstimateKnown } from "@/lib/row-estimate";
import { selectOptions } from "./heuristics";

export const DBML_MEDIA_TYPE = "application/vnd.dbml";

interface DbmlTypeName {
  type_name: string;
}

interface DbmlDefault {
  type: "expression";
  value: string;
}

interface DbmlIndexColumn {
  type: "column";
  value: string;
}

interface DbmlConstraint {
  pk?: boolean;
  unique?: boolean;
}

interface DbmlTable {
  name: string;
  schemaName: string;
  note?: string;
}

interface DbmlRef {
  name: string;
  endpoints: [DbmlEndpoint, DbmlEndpoint];
}

interface DbmlField {
  name: string;
  type: DbmlTypeName;
  not_null: boolean;
  dbdefault: DbmlDefault | undefined;
  note: string | undefined;
}

interface DbmlIndex {
  name?: string;
  unique?: boolean;
  pk?: boolean;
  columns: DbmlIndexColumn[];
}

interface DbmlEndpoint {
  tableName: string;
  schemaName: string;
  fieldNames: string[];
  relation: "1" | "*";
}

interface DbmlSchema {
  tables: DbmlTable[];
  fields: Record<string, DbmlField[]>;
  indexes: Record<string, DbmlIndex[]>;
  checks: Record<string, never[]>;
  tableConstraints: Record<string, Record<string, DbmlConstraint>>;
  refs: DbmlRef[];
  enums: never[];
}

export const dbmlTableKey = (schema: string, table: string) => `${schema}.${table}`;
const tableKey = dbmlTableKey;

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function columnNote(column: ColumnInfo, table: TableInfo, danglingFk?: string, extra?: string): string | undefined {
  const bits: string[] = [];
  if (column.comment) bits.push(oneLine(column.comment));
  const values = selectOptions(table, column);
  if (values?.length) bits.push(`enum: ${values.join(" | ")}`);
  if (column.isGenerated) bits.push("generated");
  if (danglingFk) bits.push(danglingFk);
  if (extra) bits.push(extra);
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

function toDbmlSchema(tables: TableInfo[], tableNotes?: Map<string, string>, columnNotes?: Map<string, string>): DbmlSchema {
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
      const single = fk.columns.length === 1 ? fk.columns[0] : undefined;
      if (single) outOfScopeFks.set(single, `fk → ${target}`);
      else unexpressible.push(`fk (${fk.columns.join(", ")}) → ${target}`);
    }

    schema.tables.push({
      name: table.name,
      schemaName: table.schema,
      note: [tableNote(table), ...unexpressible, tableNotes?.get(id)].filter(Boolean).join(" — "),
    });
    schema.fields[id] = table.columns.map((column) => ({
      name: column.name,
      type: { type_name: column.udtName || column.dataType },
      not_null: !column.nullable,
      dbdefault: column.default ? { type: "expression" as const, value: column.default } : undefined,
      note: columnNote(column, table, outOfScopeFks.get(column.name), columnNotes?.get(`${id}.${column.name}`)),
    }));

    const constraints: Record<string, { pk?: boolean; unique?: boolean }> = {};
    const singlePk = table.primaryKey.length === 1 ? table.primaryKey[0] : undefined;
    if (singlePk) {
      constraints[singlePk] = { pk: true };
    }
    for (const unique of table.uniqueConstraints) {
      const col = unique.length === 1 ? unique[0] : undefined;
      if (col) constraints[col] = { ...constraints[col], unique: true };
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

export function tablesToDbml(tables: TableInfo[], tableNotes?: Map<string, string>, columnNotes?: Map<string, string>): string {
  const withColumns = tables.filter((t) => t.columns.length > 0);
  if (withColumns.length === 0) return "";
  return String(importer.generateDbml(toDbmlSchema(withColumns, tableNotes, columnNotes))).trim();
}

export function connectionToDbml(
  conn: ConnectionCatalog,
  tables?: TableInfo[],
  tableNotes?: Map<string, string>,
  columnNotes?: Map<string, string>,
): string {
  const header = `// connection "${conn.connectionName}" — ${conn.engine} database "${conn.database}"`;
  const body = tablesToDbml(tables ?? conn.schemas.flatMap((s) => s.tables), tableNotes, columnNotes);
  return body ? `${header}\n${body}` : `${header}\n// no readable tables`;
}

export interface VirtualRefOptions {
  resolveConnectionName(id: string): string;
  inScope(connectionName: string): boolean;
}

function vfkExtras(vfk: VirtualFk): string[] {
  return [
    vfk.label ? `labelled "${oneLine(vfk.label)}"` : null,
    vfk.constants.length
      ? `also require ${vfk.constants
          .map((c) => `${c.side === "source" ? vfk.fromTable : vfk.toTable}.${c.toColumn} = '${c.value}'`)
          .join(" AND ")}`
      : null,
    vfk.joinHint ? `hint: ${oneLine(vfk.joinHint)}` : null,
  ].filter(Boolean) as string[];
}

export function virtualFkColumnNotes(
  virtualFks: VirtualFk[],
  connectionId: string,
  { resolveConnectionName, inScope }: VirtualRefOptions,
): Map<string, string> {
  const notes = new Map<string, string>();
  for (const vfk of virtualFks) {
    if (vfk.pairs.length !== 1) continue;
    const from = resolveConnectionName(vfk.fromConnection);
    const to = resolveConnectionName(vfk.toConnection);
    if (!inScope(from) || !inScope(to)) continue;
    const [pair] = vfk.pairs;
    if (!pair) continue;
    const extras = vfkExtras(vfk);

    if (vfk.fromConnection === connectionId) {
      notes.set(
        `${dbmlTableKey(vfk.fromSchema, vfk.fromTable)}.${pair.from}`,
        [
          "VIRTUAL RELATIONSHIP — no foreign key exists in the database",
          `join to ${to}.${vfk.toSchema}.${vfk.toTable}.${pair.to}`,
          ...extras,
        ].join(" — "),
      );
    }
    if (vfk.toConnection === connectionId) {
      notes.set(
        `${dbmlTableKey(vfk.toSchema, vfk.toTable)}.${pair.to}`,
        [
          "VIRTUAL RELATIONSHIP — no foreign key exists in the database",
          `join to ${from}.${vfk.fromSchema}.${vfk.fromTable}.${pair.from}`,
          ...extras,
        ].join(" — "),
      );
    }
  }
  return notes;
}

function virtualFkRefs(virtualFks: VirtualFk[], { resolveConnectionName, inScope }: VirtualRefOptions): string {
  const lines: string[] = [];
  for (const vfk of virtualFks) {
    if (vfk.pairs.length !== 1) continue;
    const from = resolveConnectionName(vfk.fromConnection);
    const to = resolveConnectionName(vfk.toConnection);
    if (!inScope(from) || !inScope(to) || from !== to) continue;
    const [pair] = vfk.pairs;
    if (!pair) continue;
    lines.push(`Ref: "${vfk.fromSchema}"."${vfk.fromTable}"."${pair.from}" > "${vfk.toSchema}"."${vfk.toTable}"."${pair.to}"`);
  }
  return lines.join("\n");
}

export function virtualFksToDbml(virtualFks: VirtualFk[], { resolveConnectionName, inScope }: VirtualRefOptions): string {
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
    const [pair] = vfk.pairs;
    if (from === to && pair && vfk.pairs.length === 1) {
      lines.push(`Ref: "${vfk.fromSchema}"."${vfk.fromTable}"."${pair.from}" > "${vfk.toSchema}"."${vfk.toTable}"."${pair.to}"`);
    }
    blocks.push(lines.join("\n"));
  }
  return blocks.join("\n\n");
}

export interface CatalogDbmlOptions {
  scope: string[] | undefined;
  resolveConnectionName(id: string): string;
}

export function catalogToDbml(catalog: Catalog, { scope, resolveConnectionName }: CatalogDbmlOptions): string {
  const inScope = (name: string) => !scope || scope.length === 0 || scope.includes(name);
  const options = { resolveConnectionName, inScope };
  const resolvable = catalog.virtualFks.filter((v) => v.pairs.length === 1);
  const unexpressible = catalog.virtualFks.filter((v) => v.pairs.length !== 1);

  const blocks = catalog.connections
    .filter((conn) => inScope(conn.connectionName) && !conn.error)
    .map((conn) => connectionToDbml(conn, undefined, undefined, virtualFkColumnNotes(resolvable, conn.connectionId, options)));

  const refs = virtualFkRefs(resolvable, options);
  if (refs) blocks.push(refs);
  const virtual = virtualFksToDbml(unexpressible, options);
  if (virtual) blocks.push(virtual);
  return blocks.join("\n\n");
}

export interface SubgraphDbmlOptions extends CatalogDbmlOptions {
  subgraphTableKeys?: Set<string>;
  otherTableNames?: string[];
}

export function subgraphToDbml(
  catalog: Catalog,
  { scope, resolveConnectionName, subgraphTableKeys, otherTableNames }: SubgraphDbmlOptions,
): string {
  const inScope = (name: string) => !scope || scope.length === 0 || scope.includes(name);
  const options = { resolveConnectionName, inScope };
  const resolvable = catalog.virtualFks.filter((v) => v.pairs.length === 1);
  const unexpressible = catalog.virtualFks.filter((v) => v.pairs.length !== 1);

  const blocks: string[] = [];
  for (const conn of catalog.connections) {
    if (!inScope(conn.connectionName) || conn.error) continue;

    const allTables = conn.schemas.flatMap((s) => s.tables);
    const filteredTables = subgraphTableKeys
      ? allTables.filter(
          (t) => subgraphTableKeys.has(`${conn.connectionName}.${t.schema}.${t.name}`) || subgraphTableKeys.has(`${t.schema}.${t.name}`),
        )
      : allTables;

    if (filteredTables.length > 0) {
      blocks.push(connectionToDbml(conn, filteredTables, undefined, virtualFkColumnNotes(resolvable, conn.connectionId, options)));
    }
  }

  const refs = virtualFkRefs(resolvable, options);
  if (refs) blocks.push(refs);
  const virtual = virtualFksToDbml(unexpressible, options);
  if (virtual) blocks.push(virtual);

  if (otherTableNames && otherTableNames.length > 0) {
    blocks.push(`// Other available tables in scope: ${otherTableNames.join(", ")} (use search_tables or describe_table if needed)`);
  }

  return blocks.join("\n\n");
}
