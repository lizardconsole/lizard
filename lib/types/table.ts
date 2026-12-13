import type { DbEngine } from "./connection";
import type { VirtualFk, TableOverride, ColumnOverride } from "./overrides";

export interface ColumnNumericInfo {
  precision: number | null;
  scale: number | null;
  unsigned: boolean;
}

export interface ColumnInfo {
  name: string;
  dataType: string;
  udtName: string;
  nullable: boolean;
  default: string | null;
  isGenerated: boolean;
  virtual?: boolean;
  ordinal: number;
  comment: string | null;
  enumValues: string[] | null;
  enumSchema: string | null;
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
  inColumn: string | null;
  inValues: string[] | null;
}

export interface TableInfo {
  schema: string;
  name: string;
  kind: "table" | "view";
  comment: string | null;
  rowEstimate: number;
  sizeBytes?: number | undefined;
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
  columns: string[];
  unique: boolean;
  primary: boolean;
  method: string;
  partial: boolean;
  invalid?: boolean;
  ttlSeconds?: number | undefined;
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
  fromHasSchemas: boolean;
  toConnectionName: string;
  toConnectionEngine: DbEngine;
  toHasSchemas: boolean;
}

export interface SchemaDetail extends SchemaCatalog {
  virtualFks: ResolvedVirtualFk[];
  tableOverrides: TableOverride[];
  columnOverrides: ColumnOverride[];
}

export interface FkLabelSet {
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
