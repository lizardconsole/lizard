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
  // Leading columns of the non-partial indexes — the set an ORDER BY or an
  // equality filter can actually ride an index on, which is what global search
  // (lib/data/global-search.ts) and the browse sort heuristic narrow to. A
  // column sitting second in a composite index is NOT here: a btree is only
  // ordered by its first column. Derived from `indexes` below.
  indexedColumns: string[];
  // Every index, in full. Empty when the engine couldn't report them.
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
}

export interface Catalog {
  connections: ConnectionCatalog[];
  virtualFks: VirtualFk[];
}

// ---------- client catalog API ----------
// The client never needs full table/column definitions for every connection
// up front — that doesn't scale to a fleet of many schemas. `/api/catalog`
// returns just a light connection/schema tree; table detail (and the
// overrides/virtual-FKs scoped to one connection) load lazily per schema via
// `/api/catalog/[connection]?schema=…`. Shared between the route handlers and
// the client hooks so both sides stay in sync.


// Response for `/api/catalog/[connection]?schema=…` — one schema's tables
// plus the overrides/virtual-FKs for that connection (virtual FKs may point
// at or come from other connections, but are still scoped to ones touching
// this connection).
// toConnection is a connection id, and its target may be any connection in
// the fleet. Resolved server-side (an O(1) registry hit there) so the client
// never has to search a connection list to render a reference — that search
// only worked while the client held every connection.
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

// ---------- resolved reference labels ----------

// A label cannot be keyed by the reference column's value alone. Laravel-style
// polymorphic relations reuse one id column across several parent tables and
// discriminate with a type column (`subject_id` + `subject_type`), so id `1`
// may be a Course, a Batch and a CourseLesson at once — keying by `subject_id`
// would hand the Course's title to every one of them.
//
// So each column's label set declares the source columns that identify a row's
// target: the reference column plus any source-side constant (discriminator)
// columns. Labels are keyed by those values together.
export interface FkLabelSet {
  // keyColumns[0] is the reference column; the rest are source-side
  // discriminators, sorted for determinism.
  keyColumns: string[];
  labels: Record<string, string>;
}

export type FkLabels = Record<string, FkLabelSet>;

// listRows' (app/api/data/crud.ts) response shape — both the SQL and Mongo
// paths return this. Was independently re-declared three times on the
// frontend (twice in the same file, in reference-picker-modal.tsx), with
// nothing tying any of them back to what the route actually sends.
export interface RowListResponse {
  rows: Record<string, unknown>[];
  hasMore: boolean;
  total: number | null;
  fkLabels: FkLabels;
}
