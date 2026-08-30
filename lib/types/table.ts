// Catalog/introspection types: connection → schema → table, fully qualified
// so nothing is ambiguous across the fleet.
import type { DbEngine } from "./connection";
import type { VirtualFk, TableOverride, ColumnOverride } from "./overrides";

// Precision/scale/sign metadata for a numeric-family column — null on the
// column itself for anything non-numeric, so no dead keys ride along on
// every text/date/bool/json column just to say "not applicable".
export interface ColumnNumericInfo {
  precision: number | null; // total digits (or bits, for plain integers)
  scale: number | null; // digits after the decimal point; 0 for integers
  unsigned: boolean; // MySQL-only — Postgres has no unsigned integer types
}

export interface ColumnInfo {
  name: string;
  dataType: string; // formatted type e.g. "character varying(255)"
  udtName: string; // underlying type e.g. "varchar", "int8", enum name
  nullable: boolean;
  default: string | null;
  isGenerated: boolean;
  // Synthesized by promoteColumns from extra.virtual — name is a raw SQL
  // expression to render, not a real identifier.
  virtual?: boolean;
  ordinal: number;
  comment: string | null;
  enumValues: string[] | null;
  // The schema the enum type itself is defined in — may differ from the
  // column's own table schema (e.g. one enum shared by every tenant schema
  // in a schema-per-tenant layout). Needed to schema-qualify a cast to this
  // type; null for non-enum columns and engines with no type namespace.
  enumSchema: string | null;
  // Same idea, for an array column whose *element* type is a custom enum
  // (udtName here names the anonymous array wrapper type, not the enum) —
  // needed to schema-qualify a `<elem_type>[]` cast. Null otherwise.
  arrayElementEnumSchema: string | null;
  maxLength: number | null;
  numeric: ColumnNumericInfo | null;
}

export interface ForeignKeyInfo {
  constraintName: string;
  columns: string[];
  referencedSchema: string;
  referencedTable: string;
  referencedColumns: string[];
}

export interface CheckConstraintInfo {
  name: string;
  expression: string;
  // populated when the check is a simple `col IN (...)` — drives select widgets
  inColumn: string | null;
  inValues: string[] | null;
}

export interface TableInfo {
  schema: string;
  name: string;
  kind: "table" | "view";
  comment: string | null;
  rowEstimate: number;
  columns: ColumnInfo[];

  primaryKey: string[];
  foreignKeys: ForeignKeyInfo[];
  uniqueConstraints: string[][];
  checkConstraints: CheckConstraintInfo[];
  indexedColumns: string[];
  indexes: IndexInfo[];
}

export interface IndexInfo {
  name: string;
  // Key columns in index order. An expression appears as "(expression)".
  columns: string[];
  unique: boolean;
  primary: boolean;
  // btree, gin, hash, … — "" when the engine doesn't say.
  method: string;
  // Covers only part of the table, so an unfiltered scan can't use it.
  partial: boolean;
}

export interface SchemaCatalog {
  name: string;
  tables: TableInfo[];
}

export interface ConnectionCatalog {
  connectionId: string;
  connectionName: string;
  engine: DbEngine;
  database: string;
  schemas: SchemaCatalog[];
  fetchedAt: string;
  error?: string;
  tags?: string[];
  description?: string | null;
}

export interface Catalog {
  connections: ConnectionCatalog[];
  virtualFks: VirtualFk[];
}

export interface ResolvedVirtualFk extends VirtualFk {
  fromConnectionName: string;
  fromConnectionEngine: DbEngine;
  toConnectionName: string;
  toConnectionEngine: DbEngine;
}

export interface SchemaDetail extends SchemaCatalog {
  virtualFks: ResolvedVirtualFk[];
  tableOverrides: TableOverride[];
  columnOverrides: ColumnOverride[];
}

export interface FkLabelSet {
  // keyColumns[0] is the reference column; the rest are source-side
  // discriminators, sorted for determinism.
  keyColumns: string[];
  labels: Record<string, string>;
}

export type FkLabels = Record<string, FkLabelSet>;

export interface RowListResponse {
  rows: Record<string, unknown>[];
  hasMore: boolean;
  total: number | null;
  fkLabels: FkLabels;
}
