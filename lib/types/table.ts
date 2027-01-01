import type { DBEngine } from "./connection";
import type { Widget } from "@/lib/data/widgets";
import type { VirtualFk, VfkConstant, TableOverride, ColumnOverride, ColumnOptionEntry } from "./overrides";

export interface ColumnNumericInfo {
  precision: number | null;
  scale: number | null;
  unsigned: boolean;
}

export interface ColumnEnum {
  schema: string | null;
  values: string[];
  labels: Record<string, string>;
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
  enum: ColumnEnum | null;
  maxLength: number | null;
  numeric: ColumnNumericInfo | null;
}

export interface ForeignKeyInfo {
  constraintName: string;
  columns: string[];
  referencedSchema: string | null;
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

export type TableShape = Omit<TableInfo, "foreignKeys">;

export interface SchemaTable extends TableInfo {
  schema: string | null;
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
  name: string | null;
  tables: TableInfo[];
}

export interface ConnectionCatalog {
  connectionId: string;
  connectionName: string;
  engine: DBEngine;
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

export interface TableScope {
  connectionId: string;
  schema: string | null;
  table: string;
}

export interface RelationEnd extends TableScope {
  columns: string[];
}

export interface Relation {
  id: string;
  name: string | null;
  virtualId: string | null;
  from: RelationEnd;
  to: RelationEnd;
  constants: VfkConstant[];
}

export interface CatalogColumn extends Pick<ColumnInfo, "name" | "dataType" | "udtName" | "nullable" | "numeric"> {
  hasDefault: boolean;
  label: string | null;
  widget: Widget;
  hidden: boolean;
  hiddenInGrid: boolean;
  showOnCard: boolean;
  readonly: boolean;
  redacted: boolean;
  help: string | null;
  options: ColumnOptionEntry[] | null;
  required: boolean;
}

export interface CatalogTable extends Pick<
  TableInfo,
  "name" | "kind" | "comment" | "rowEstimate" | "sizeBytes" | "primaryKey" | "indexedColumns"
> {
  columns: CatalogColumn[];
  label: string | null;
  hidden: boolean;
  hasRealKey: boolean;
  displayColumn: string | null;
  updatedAtColumn: string | null;
  searchable: boolean;
  tags: string[];
}

export interface CatalogResponse {
  schema: string | null;
  tables: CatalogTable[];
  relations: Relation[];
}

export interface ConnectionOverrides {
  tables: TableOverride[];
  columns: ColumnOverride[];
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
