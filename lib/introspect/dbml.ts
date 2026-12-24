import { importer } from "@dbml/core";
import type { Catalog, ColumnInfo, ConnectionCatalog, SchemaTable, VirtualFk } from "@/lib/types";
import { qualifiedName } from "@/lib/utils";
import { isRowEstimateKnown } from "@/lib/row-estimate";
import { selectOptions } from "./heuristics";
import { inScope, schemaTables } from "./catalog-index";
import { resolveToSchema, vfkMatchesSource } from "./virtual-fk";

export const DBML_MEDIA_TYPE = "application/vnd.dbml";

interface DBMLTypeName {
  type_name: string;
}

interface DBMLDefault {
  type: "expression";
  value: string;
}

interface DBMLIndexColumn {
  type: "column";
  value: string;
}

interface DBMLConstraint {
  pk?: boolean;
  unique?: boolean;
}

interface DBMLTable {
  name: string;
  schemaName: string | null;
  note?: string;
}

interface DBMLRef {
  name: string;
  endpoints: [DBMLEndpoint, DBMLEndpoint];
}

interface DBMLField {
  name: string;
  type: DBMLTypeName;
  not_null: boolean;
  dbdefault: DBMLDefault | undefined;
  note: string | undefined;
}

interface DBMLIndex {
  name?: string;
  unique?: boolean;
  pk?: boolean;
  columns: DBMLIndexColumn[];
}

interface DBMLEndpoint {
  tableName: string;
  schemaName: string | null;
  fieldNames: string[];
  relation: "1" | "*";
}

interface DBMLSchema {
  tables: DBMLTable[];
  fields: Record<string, DBMLField[]>;
  indexes: Record<string, DBMLIndex[]>;
  checks: Record<string, never[]>;
  tableConstraints: Record<string, Record<string, DBMLConstraint>>;
  refs: DBMLRef[];
  enums: never[];
}

const QUOTED_OR_LITERAL = /`[^`]*`|\/\/[^\n]*|'(?:[^'\\]|\\.)*'|"([^"\n]*)"/g;
const SIMPLE_IDENTIFIER = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

export function schema2prompt(dbml: string): string {
  const compact = dbml.replace(QUOTED_OR_LITERAL, function unquote(match, name: string | undefined) {
    return name !== undefined && SIMPLE_IDENTIFIER.test(name) ? name : match;
  });
  return `\`\`\`dbml\n${compact}\n\`\`\``;
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

interface ColumnNoteOptions {
  hints: boolean;
  danglingFk?: string | undefined;
  extra?: string | undefined;
}

function columnNote(column: ColumnInfo, table: SchemaTable, { hints, danglingFk, extra }: ColumnNoteOptions): string | undefined {
  const bits: string[] = [];
  if (column.comment) bits.push(oneLine(column.comment));
  const values = hints ? selectOptions(table, column) : undefined;
  if (values?.length) bits.push(`enum: ${values.join(" | ")}`);
  if (column.isGenerated) bits.push("generated");
  if (danglingFk) bits.push(danglingFk);
  if (extra) bits.push(extra);
  return bits.length ? bits.join(" — ") : undefined;
}

interface TableNoteOptions {
  hints: boolean;
}

function tableNote(table: SchemaTable, { hints }: TableNoteOptions): string | undefined {
  const bits: string[] = [];
  if (table.comment) bits.push(oneLine(table.comment));
  if (table.kind === "view") bits.push("view");
  if (hints) bits.push(isRowEstimateKnown(table.rowEstimate) ? `~${table.rowEstimate} rows` : "row count unknown");
  for (const check of table.checkConstraints ?? []) {
    if (!check.inColumn && check.expression) {
      bits.push(`check: ${oneLine(check.expression)}`);
    }
  }
  return bits.join(" — ");
}

function indexColumns(columns: string[]): DBMLIndexColumn[] {
  return [...new Set(columns)].map((value) => ({ type: "column", value }));
}

interface DBMLSchemaOptions {
  hints: boolean;
  tableNotes?: Map<string, string> | undefined;
  columnNotes?: Map<string, string> | undefined;
  connectionPrefix?: string | undefined;
}

function toDBMLSchema(tables: SchemaTable[], { hints, tableNotes, columnNotes, connectionPrefix }: DBMLSchemaOptions): DBMLSchema {
  const schema: DBMLSchema = {
    tables: [],
    fields: {},
    indexes: {},
    checks: {},
    tableConstraints: {},
    refs: [],
    enums: [],
  };
  const present = new Set(tables.map((t) => qualifiedName(t.schema, t.name)));
  const written = (schemaName: string | null) => (connectionPrefix ? qualifiedName(connectionPrefix, schemaName) : schemaName);

  for (const table of tables) {
    const id = qualifiedName(table.schema, table.name);
    const key = qualifiedName(written(table.schema), table.name);
    const outOfScopeFks = new Map<string, string>();
    const unexpressible: string[] = [];
    for (const fk of table.foreignKeys) {
      if (present.has(qualifiedName(fk.referencedSchema, fk.referencedTable))) continue;
      const target = qualifiedName(fk.referencedSchema, fk.referencedTable, fk.referencedColumns.join(","));
      const single = fk.columns.length === 1 ? fk.columns[0] : undefined;
      if (single) outOfScopeFks.set(single, `fk → ${target}`);
      else unexpressible.push(`fk (${fk.columns.join(", ")}) → ${target}`);
    }

    schema.tables.push({
      name: table.name,
      schemaName: written(table.schema),
      note: [tableNote(table, { hints }), ...unexpressible, tableNotes?.get(id)].filter(Boolean).join(" — "),
    });
    schema.fields[key] = table.columns.map((column) => ({
      name: column.name,
      type: { type_name: column.udtName || column.dataType },
      not_null: !column.nullable,
      dbdefault: column.default ? { type: "expression" as const, value: column.default } : undefined,
      note: columnNote(column, table, {
        hints,
        danglingFk: outOfScopeFks.get(column.name),
        extra: columnNotes?.get(`${id}.${column.name}`),
      }),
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
    schema.tableConstraints[key] = constraints;

    const columnNames = new Set(table.columns.map((c) => c.name));
    const indexes: DBMLIndex[] = [];

    if (table.primaryKey.length > 1 && table.primaryKey.every((c) => columnNames.has(c))) {
      indexes.push({
        name: `${table.name}_pk`,
        pk: true,
        columns: indexColumns(table.primaryKey),
      });
    }

    for (const unique of table.uniqueConstraints) {
      if (unique.length > 1 && unique.every((c) => columnNames.has(c))) {
        indexes.push({
          name: `${table.name}_${unique.join("_")}_unique`,
          unique: true,
          columns: indexColumns(unique),
        });
      }
    }

    for (const index of table.indexes) {
      if (!index.primary && index.columns.length > 0 && index.columns.every((c) => columnNames.has(c))) {
        indexes.push({
          name: index.name,
          unique: index.unique,
          columns: indexColumns(index.columns),
        });
      }
    }
    schema.indexes[key] = indexes;

    for (const fk of table.foreignKeys) {
      if (!present.has(qualifiedName(fk.referencedSchema, fk.referencedTable))) continue;
      schema.refs.push({
        name: fk.constraintName,
        endpoints: [
          { tableName: table.name, schemaName: written(table.schema), fieldNames: fk.columns, relation: "*" },
          {
            tableName: fk.referencedTable,
            schemaName: written(fk.referencedSchema),
            fieldNames: fk.referencedColumns,
            relation: "1",
          },
        ],
      });
    }
  }
  return schema;
}

export function estimateDBMLChars(tables: SchemaTable[]): number {
  let total = 0;
  for (const table of tables) {
    total += (table.schema?.length ?? 0) + table.name.length + 24;
    total += (table.comment?.length ?? 0) + 24;
    for (const column of table.columns) {
      total += column.name.length + (column.udtName || column.dataType).length + (column.comment?.length ?? 0) + 24;
    }
    total += table.indexes.length * 40;
    total += table.foreignKeys.length * 70;
  }
  return total;
}

export function tablesToDBML(tables: SchemaTable[], tableNotes?: Map<string, string>, columnNotes?: Map<string, string>): string {
  const withColumns = tables.filter((t) => t.columns.length > 0);
  if (withColumns.length === 0) return "";
  return String(importer.generateDbml(toDBMLSchema(withColumns, { hints: true, tableNotes, columnNotes }))).trim();
}

export function connectionSchemaDBML(conn: ConnectionCatalog, virtualFks: VirtualFk[]): string {
  const header = `// ${conn.engine} database "${conn.database}" (connection "${conn.connectionName}"), exported by Lizard`;
  const readable = schemaTables(conn).filter((t) => t.columns.length > 0);
  const known = new Set(readable.map((t) => qualifiedName(t.schema, t.name)));
  const tables = readable.map((t) => withVirtualFks(t, { virtualFks, connectionId: conn.connectionId, known }));
  const body = tables.length ? String(importer.generateDbml(toDBMLSchema(tables, { hints: false }))).trim() : "// no readable tables";
  return `${header}\n${body}\n`;
}

interface VirtualFkMerge {
  virtualFks: VirtualFk[];
  connectionId: string;
  known: Set<string>;
}

function withVirtualFks(table: SchemaTable, { virtualFks, connectionId, known }: VirtualFkMerge): SchemaTable {
  const fkKey = (columns: string[], schema: string | null, name: string, refColumns: string[]) =>
    `${columns}>${qualifiedName(schema, name)}(${refColumns})`;
  const seen = new Set(table.foreignKeys.map((fk) => fkKey(fk.columns, fk.referencedSchema, fk.referencedTable, fk.referencedColumns)));
  const foreignKeys = [...table.foreignKeys];
  for (const v of virtualFks) {
    if (v.pairs.length === 0 || !vfkMatchesSource(v, connectionId, table.schema, table.name)) continue;
    const toSchema = resolveToSchema(v, table.schema);
    if (!known.has(qualifiedName(toSchema, v.toTable))) continue;
    const columns = v.pairs.map((p) => p.from);
    const referencedColumns = v.pairs.map((p) => p.to);
    const key = fkKey(columns, toSchema, v.toTable, referencedColumns);
    if (seen.has(key)) continue;
    seen.add(key);
    foreignKeys.push({
      constraintName: refName(v.label && v.fromTable !== table.name ? `${v.label} ${table.name}` : v.label).trim(),
      columns,
      referencedSchema: toSchema,
      referencedTable: v.toTable,
      referencedColumns,
    });
  }
  return { ...table, foreignKeys };
}

export interface ConnectionDBMLOptions {
  tables?: SchemaTable[] | undefined;
  tableNotes?: Map<string, string> | undefined;
  columnNotes?: Map<string, string> | undefined;
  qualified?: boolean | undefined;
}

export function connectionToDBML(
  conn: ConnectionCatalog,
  { tables, tableNotes, columnNotes, qualified }: ConnectionDBMLOptions = {},
): string {
  const header = `// connection "${conn.connectionName}" — ${conn.engine} database "${conn.database}"`;
  const withColumns = (tables ?? schemaTables(conn)).filter((t) => t.columns.length > 0);
  if (withColumns.length === 0) return `${header}\n// no readable tables`;
  const connectionPrefix = qualified ? conn.connectionName : undefined;
  const body = String(importer.generateDbml(toDBMLSchema(withColumns, { hints: true, tableNotes, columnNotes, connectionPrefix }))).trim();
  return `${header}\n${body}`;
}

export interface VirtualRefOptions {
  resolveConnectionName(id: string): string;
  inScope(connectionName: string): boolean;
  qualified?: boolean | undefined;
}

function refColumns(columns: string[]): string {
  return columns.length === 1 ? `"${columns[0]}"` : `(${columns.map((c) => `"${c}"`).join(", ")})`;
}

function refName(label: string | null): string {
  const name = (label ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return name ? ` ${/^[0-9]/.test(name) ? `_${name}` : name}` : "";
}

function joinConditions(vfk: VirtualFk): string {
  const required = vfk.constants.map((c) => `${c.side === "source" ? vfk.fromTable : vfk.toTable}.${c.toColumn} = '${c.value}'`);
  const bits = [required.length ? `also require ${required.join(" AND ")}` : null, vfk.joinHint ? `hint: ${oneLine(vfk.joinHint)}` : null];
  const text = bits.filter(Boolean).join("; ");
  return text ? ` // ${text}` : "";
}

export interface DBMLFieldRef {
  schema: string | null;
  table: string;
  columns: string[];
}

function fieldRef({ schema, table, columns }: DBMLFieldRef): string {
  return `${refTable(schema, table)}.${refColumns(columns)}`;
}

export function dbmlRef(from: DBMLFieldRef, to: DBMLFieldRef): string {
  return `Ref: ${fieldRef(from)} > ${fieldRef(to)}`;
}

function virtualFkRef(vfk: VirtualFk, from: string, to: string, qualified: boolean): string {
  const sameConnection = from === to && !qualified;
  const source = fieldRef({
    schema: sameConnection ? vfk.fromSchema : qualifiedName(from, vfk.fromSchema),
    table: vfk.fromTable,
    columns: vfk.pairs.map((p) => p.from),
  });
  const target = fieldRef({
    schema: sameConnection ? vfk.toSchema : qualifiedName(to, vfk.toSchema),
    table: vfk.toTable,
    columns: vfk.pairs.map((p) => p.to),
  });
  return `Ref${refName(vfk.label)}: ${source} > ${target}${joinConditions(vfk)}`;
}

function refTable(schema: string | null, table: string): string {
  return schema ? `"${schema}"."${table}"` : `"${table}"`;
}

export function virtualFkRefs(virtualFks: VirtualFk[], { resolveConnectionName, inScope, qualified = false }: VirtualRefOptions): string {
  const lines: string[] = [];
  for (const vfk of virtualFks) {
    if (vfk.pairs.length === 0) continue;
    const from = resolveConnectionName(vfk.fromConnection);
    const to = resolveConnectionName(vfk.toConnection);
    if (!inScope(from) || !inScope(to)) continue;
    lines.push(virtualFkRef(vfk, from, to, qualified));
  }
  return lines.join("\n");
}

export interface CatalogDBMLOptions {
  scope: string[] | undefined;
  resolveConnectionName(id: string): string;
}

function scopeFilter(scope: string[] | undefined): (name: string) => boolean {
  return (name) => inScope(name, scope);
}

function readableConnections(catalog: Catalog, scope?: string[]): ConnectionCatalog[] {
  const inScope = scopeFilter(scope);
  return catalog.connections.filter((conn) => inScope(conn.connectionName) && !conn.error);
}

export function isMultiConnectionDBML(catalog: Catalog, scope?: string[]): boolean {
  return readableConnections(catalog, scope).length > 1;
}

export function catalogToDBML(catalog: Catalog, { scope, resolveConnectionName }: CatalogDBMLOptions): string {
  const inScope = scopeFilter(scope);
  const connections = readableConnections(catalog, scope);
  const qualified = connections.length > 1;
  const blocks = connections.map((conn) => connectionToDBML(conn, { qualified }));
  const refs = virtualFkRefs(catalog.virtualFks, { resolveConnectionName, inScope, qualified });
  if (refs) blocks.push(refs);
  return blocks.join("\n\n");
}

export interface SubgraphDBMLOptions extends CatalogDBMLOptions {
  subgraphTableKeys?: Set<string>;
  otherTableNames?: string[];
}

export function subgraphToDBML(
  catalog: Catalog,
  { scope, resolveConnectionName, subgraphTableKeys, otherTableNames }: SubgraphDBMLOptions,
): string {
  const inScope = scopeFilter(scope);
  const connections = readableConnections(catalog, scope);
  const qualified = connections.length > 1;
  const blocks: string[] = [];
  for (const conn of connections) {
    const allTables = schemaTables(conn);
    const filteredTables = subgraphTableKeys
      ? allTables.filter(
          (t) =>
            subgraphTableKeys.has(qualifiedName(conn.connectionName, t.schema, t.name)) ||
            subgraphTableKeys.has(qualifiedName(t.schema, t.name)),
        )
      : allTables;

    if (filteredTables.length > 0) blocks.push(connectionToDBML(conn, { tables: filteredTables, qualified }));
  }

  const refs = virtualFkRefs(catalog.virtualFks, { resolveConnectionName, inScope, qualified });
  if (refs) blocks.push(refs);

  if (otherTableNames && otherTableNames.length > 0) {
    blocks.push(`// Tables not shown here: ${otherTableNames.join(", ")}`);
  }

  return blocks.join("\n\n");
}
