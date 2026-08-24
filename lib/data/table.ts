import type { Dialect } from "@/app/api/database/driver";
import type {
  ColumnInfo,
  ColumnNumericInfo,
  TableInfo,
  ForeignKeyInfo,
  CheckConstraintInfo,
  IndexInfo,
} from "@/lib/types";
import { CrudError } from "@/lib/errors";
import { assertSafeFragment } from "@/lib/guard/expr-guard";

export class Column implements ColumnInfo {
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

  // null for a Mongo-backed table — Mongo has no SQL dialect (see
  // app/api/database/registry.ts's Driver.dialect), and the mongo data path
  // (app/api/database/mongo/data.ts) never renders a column through this
  // class; it reads ColumnInfo fields directly off the plain object.
  #dialect: Dialect | null;

  constructor(info: ColumnInfo, dialect: Dialect | null) {
    this.name = info.name;
    this.dataType = info.dataType;
    this.udtName = info.udtName;
    this.nullable = info.nullable;
    this.default = info.default;
    this.isGenerated = info.isGenerated;
    this.virtual = info.virtual;
    this.ordinal = info.ordinal;
    this.comment = info.comment;
    this.enumValues = info.enumValues;
    this.enumSchema = info.enumSchema;
    this.arrayElementEnumSchema = info.arrayElementEnumSchema;
    this.maxLength = info.maxLength;
    this.numeric = info.numeric;
    this.#dialect = dialect;
  }

  get dialect(): Dialect {
    if (!this.#dialect) throw new Error(`Column "${this.name}" has no SQL dialect (Mongo has no SQL rendering)`);
    return this.#dialect;
  }

  ref(tableAlias?: string): string {
    if (this.virtual) return `(${assertSafeFragment(this.name)})`;
    const ident = this.dialect.quoteIdent(this.name);
    return tableAlias ? `${tableAlias}.${ident}` : ident;
  }

  toSelect(tableAlias?: string): string {
    if (!this.virtual) {
      const ident = this.dialect.quoteIdent(this.name);
      return tableAlias ? `${tableAlias}.${ident}` : ident;
    }
    // this.name IS the raw expression here — without an explicit alias the
    // driver would hand back a driver-chosen name (?column?/col_0), breaking
    // every downstream row-keying assumption.
    return `(${assertSafeFragment(this.name)}) AS ${this.dialect.quoteIdent(this.name)}`;
  }

  toString(): string {
    return this.ref();
  }

  toText(tableAlias?: string): string {
    return this.dialect.castToText(this.ref(tableAlias));
  }

  dateTrunc(tableAlias?: string): string {
    return this.dialect.dateTrunc(this.ref(tableAlias));
  }

  caseInsensitiveLike(placeholder: string, tableAlias?: string): string {
    return this.dialect.caseInsensitiveLike(this.ref(tableAlias), placeholder);
  }
}

export class Table implements TableInfo {
  schema: string;
  name: string;
  kind: "table" | "view";
  comment: string | null;
  rowEstimate: number;
  columns: Column[];
  primaryKey: string[];
  foreignKeys: ForeignKeyInfo[];
  uniqueConstraints: string[][];
  checkConstraints: CheckConstraintInfo[];
  indexedColumns: string[];
  indexes: IndexInfo[];

  #index: Map<string, Column>;

  constructor(info: TableInfo, dialect: Dialect | null) {
    this.schema = info.schema;
    this.name = info.name;
    this.kind = info.kind;
    this.comment = info.comment;
    this.rowEstimate = info.rowEstimate;
    this.columns = info.columns.map((c) => (c instanceof Column ? c : new Column(c, dialect)));
    this.primaryKey = info.primaryKey;
    this.foreignKeys = info.foreignKeys;
    this.uniqueConstraints = info.uniqueConstraints;
    this.checkConstraints = info.checkConstraints;
    this.indexedColumns = info.indexedColumns;
    this.indexes = info.indexes;
    this.#index = new Map(this.columns.map((c) => [c.name, c]));
  }

  findColumn(name: string): Column | undefined {
    return this.#index.get(name);
  }

  column(name: string): Column {
    const col = this.#index.get(name);
    if (!col) throw new CrudError(`Unknown column: ${name}`);
    return col;
  }
}
