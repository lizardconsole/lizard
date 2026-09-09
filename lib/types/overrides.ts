export interface VfkPair {
  from: string; // source column
  to: string; // target column
}

// polymorphic discriminator: source.subject_type = 'App\Models\Course'.
export interface VfkConstant {
  toColumn: string;
  side: "source" | "target";
  value: string; // compared as text
}

export interface VirtualFk {
  id: string;
  fromConnection: string;
  fromSchema: string;
  fromTable: string;
  toConnection: string; // connection id, same reasoning
  toSchema: string;
  toTable: string;
  pairs: VfkPair[];
  constants: VfkConstant[];
  label: string | null;
  joinHint: string | null;
}

export interface TableOverride {
  connectionId: string;
  schema: string;
  table: string;
  hidden: boolean;
  displayColumn: string | null;
  label: string | null;

  primaryKey: string[] | null;

  searchable: boolean;

  defaultSort: string | null;
  defaultSortDir: "asc" | "desc" | null;

  tags: string[];
}

export interface ColumnOverride {
  connectionId: string;
  schema: string;
  table: string;
  column: string;
  label: string | null;
  widget: string | null;
  hidden: boolean;

  hiddenInGrid: boolean;

  // non-hidden columns instead.
  showOnCard: boolean;
  readonly: boolean;
  redacted: boolean;
  sortOrder: number | null;
  help: string | null;

  options: ColumnOptionEntry[] | null;
  extra: ColumnOverrideExtra;
}

export type ColumnOptionEntry = string | { name: string; label: string };

export interface ColumnOverrideExtra {
  virtual: boolean;
}
