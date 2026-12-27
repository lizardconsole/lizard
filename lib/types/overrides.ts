export interface VfkPair {
  from: string;
  to: string;
}

export interface VfkConstant {
  toColumn: string;
  side: "source" | "target";
  value: string;
}

export interface VirtualFk {
  id: string;
  fromConnection: string;
  fromSchema: string | null;
  fromTable: string;
  toConnection: string;
  toSchema: string | null;
  toTable: string;
  pairs: VfkPair[];
  constants: VfkConstant[];
  label: string | null;
  joinHint: string | null;
}

export interface TableOverride {
  connectionId: string;
  schema: string | null;
  table: string;
  hidden: boolean;
  displayColumn: string | null;
  label: string | null;
  note: string | null;

  primaryKey: string[] | null;

  searchable: boolean;

  defaultSort: string | null;
  defaultSortDir: "asc" | "desc" | null;

  tags: string[];
}

export interface ColumnOverride {
  id: string;
  connectionId: string;
  schema: string | null;
  table: string;
  column: string;
  label: string | null;
  widget: string | null;
  hidden: boolean;

  hiddenInGrid: boolean;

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

export interface ColumnOverridePatch {
  label?: string | null | undefined;
  widget?: string | null | undefined;
  hidden?: boolean | undefined;
  hiddenInGrid?: boolean | undefined;
  showOnCard?: boolean | undefined;
  readonly?: boolean | undefined;
  redacted?: boolean | undefined;
  help?: string | null | undefined;
  options?: ColumnOptionEntry[] | null | undefined;
}

export interface ColumnOverridePatchInput {
  connectionId: string;
  schema: string | null;
  table: string;
  column: string;
  patch: ColumnOverridePatch;
}
