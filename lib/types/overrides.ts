export interface VfkPair {
  from: string; // source column
  to: string; // target column
}

// Constant predicate pinning one side of the relation, e.g. a Laravel
// polymorphic discriminator: source.subject_type = 'App\Models\Course'.
export interface VfkConstant {
  toColumn: string;
  side: "source" | "target";
  value: string; // compared as text
}

export interface VirtualFk {
  id: string;
  // connection id, not name — a name is mutable (rename in Settings), which
  // would silently orphan this relationship if it were the join key instead.
  fromConnection: string;
  fromSchema: string;
  fromTable: string;
  toConnection: string; // connection id, same reasoning
  // toSchema may be a literal, or the sentinel "$schema" meaning "resolve in the
  toSchema: string;
  toTable: string;
  // Equi-join column pairs (>= 1). pairs[0].from is the display column: the one
  // that renders as a reference and whose value keys the resolved label map.
  pairs: VfkPair[];
  // Extra constant predicates AND-ed onto the target lookup.
  constants: VfkConstant[];
  label: string | null;
  // Free-text join expression for conditions too complex to execute (OR,
  // functions, subqueries). Fed to the AI as a hint only; never run.
  joinHint: string | null;
}

export interface TableOverride {
  connectionId: string;
  schema: string;
  table: string;
  hidden: boolean;
  displayColumn: string | null;
  label: string | null;
  // "pretend" primary key for a table introspection found no PK/unique
  // constraint on (e.g. a Laravel-style pivot table) — lets editing/delete
  // work by giving the client (and the server's existing no-real-key
  // fallback in pkWhere) columns to match a row on. Ignored when the table
  // already has a real PK/unique constraint.
  primaryKey: string[] | null;
  // Opts this table out of cross-table global search when explicitly set to
  // false (see lib/data/global-search.ts) — tables default to searchable
  // when no override row exists at all, since requiring an admin to opt in
  // one table at a time doesn't scale to a real schema. Search itself still
  // only ever queries indexed columns, which is what actually bounds the
  // per-table cost regardless of how many tables are in scope.
  searchable: boolean;
  // Grid settings (customize page) — the sort applied when nobody's picked
  // one yet this session. Falls back to the last date/timestamp column
  // descending, then primary-key order, when unset (see defaultSortFor in
  // app/api/data/crud.ts).
  defaultSort: string | null;
  defaultSortDir: "asc" | "desc" | null;
}

export interface ColumnOverride {
  connectionId: string;
  schema: string;
  table: string;
  column: string;
  label: string | null;
  widget: string | null;
  hidden: boolean;
  // Hides the column from the Table/Kanban/Gallery grid only — unlike
  // `hidden`, the record view/edit pages still show it. For wide-content
  // widgets (html/markdown/longtext) that clutter a grid row but are still
  // worth reading/editing on the record itself.
  hiddenInGrid: boolean;
  // Explicit opt-in for kanban/gallery cards (customize page) — when no
  // column in a table has this set, CardFields falls back to the first 4
  // non-hidden columns instead.
  showOnCard: boolean;
  readonly: boolean;
  redacted: boolean;
  sortOrder: number | null;
  help: string | null;
  // Explicit allowed values for a column with no native enum/check
  // constraint — setting this activates the "select" widget even without
  // also setting `widget` explicitly. A bare string carries no custom label
  // (shown as-is); `{name, label}` overrides the display label for that
  // value — used both for a fully custom value set and, for a column that's
  // enum-like natively, to attach labels on top of the native value list
  // (see column-overrides-editor.tsx's OptionsEditor and use-table-meta.tsx's
  // merge for how the two cases are told apart: native or not).
  options: ColumnOptionEntry[] | null;
  extra: ColumnOverrideExtra;
}

export type ColumnOptionEntry = string | { name: string; label: string };

export interface ColumnOverrideExtra {
  virtual: boolean;
}
