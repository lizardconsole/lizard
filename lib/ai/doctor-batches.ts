import { search } from "fast-fuzzy";
import type { SchemaTable, TableOverride } from "@/lib/types";
import { estimateDBMLChars } from "@/lib/introspect/dbml";
import { qualifiedName } from "@/lib/utils";
import { resolveTableOverride } from "@/lib/introspect/overrides";

export interface DoctorBatch {
  id: string;
  tables: SchemaTable[];
}

const FK_SUFFIX_RE = /(?:[_-][iI][dD]|(?<=[a-z0-9])I[dD])$/;
const BARE_ID_RE = /^[_-]?[iI][dD]$/;
const FUZZY_MIN_SCORE = 0.6;

interface RelationshipScopeOptions {
  charBudget: number;
  perColumn: number;
}

interface CandidateHit {
  name: string;
  score: number;
  best: boolean;
}

export function batchTables(tables: SchemaTable[], size: number, charBudget = Number.POSITIVE_INFINITY): DoctorBatch[] {
  const step = Math.max(1, size);
  const groups: SchemaTable[][] = [];
  let current: SchemaTable[] = [];
  let chars = 0;
  for (const table of tables) {
    const tableChars = estimateDBMLChars([table]);
    if (current.length > 0 && (current.length >= step || chars + tableChars > charBudget)) {
      groups.push(current);
      current = [];
      chars = 0;
    }
    current.push(table);
    chars += tableChars;
  }
  if (current.length > 0) groups.push(current);
  return groups.map((group, i) => ({ id: `b${i + 1}`, tables: group }));
}

export function compactTable(table: SchemaTable): SchemaTable {
  const keys = new Set([
    ...table.primaryKey,
    ...table.uniqueConstraints.flat(),
    ...table.indexes.filter((i) => i.unique || i.primary).flatMap((i) => i.columns),
  ]);
  const columns = keys.size > 0 ? table.columns.filter((c) => keys.has(c.name)) : table.columns.slice(0, 1);
  return { ...table, columns, foreignKeys: [], indexes: [], checkConstraints: [] };
}

export function unlabelledTables(tables: SchemaTable[], overrides: TableOverride[], connectionId: string): SchemaTable[] {
  return tables.filter((t) => !resolveTableOverride(overrides, connectionId, t.schema, t.name)?.label);
}

export function undescribedTables(tables: SchemaTable[]): SchemaTable[] {
  return tables.filter((t) => !t.comment || t.columns.every((c) => !c.comment));
}

export function unresolvedForeignKeyColumns(table: SchemaTable, tableNames: ReadonlySet<string> = new Set()): string[] {
  const declared = new Set(table.foreignKeys.flatMap((fk) => fk.columns));
  return table.columns
    .filter((c) => !declared.has(c.name) && !BARE_ID_RE.test(c.name) && (hasIdSuffix(c.name) || gluedTableId(c.name, tableNames) !== null))
    .map((c) => c.name);
}

function gluedTableId(column: string, tableNames: ReadonlySet<string>): string | null {
  const lower = column.toLowerCase();
  if (!lower.endsWith("id") || lower.includes("_") || lower.includes("-")) return null;
  const base = lower.slice(0, -2);
  if (!base) return null;
  return [base, `${base}s`, `${base}es`].some((name) => tableNames.has(name)) ? base : null;
}

function hasIdSuffix(column: string): boolean {
  return FK_SUFFIX_RE.test(column);
}

/**
 * Splits a column name into lowercase words with its id suffix removed, so it can be
 * fuzzy-matched against table names whatever the naming style:
 * `parentAccountId` → "parent account", `HTTPRequest_id` → "http request", `user-id` → "user".
 * Words break at `_`/`-`, at a lowercase-to-uppercase change, and before the last capital of an acronym.
 */
function stem(column: string): string {
  const base = hasIdSuffix(column) ? column.replace(FK_SUFFIX_RE, "") : column.slice(0, -2);
  return base
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
}

export class TableIndex {
  private readonly byKey = new Map<string, SchemaTable>();
  private readonly byName: Map<string, SchemaTable[]>;
  private readonly lowerNames: ReadonlySet<string>;
  private readonly hasSchemas: boolean;

  constructor(tables: SchemaTable[]) {
    for (const t of tables) this.byKey.set(qualifiedName(t.schema, t.name), t);
    this.byName = Map.groupBy(tables, (t) => t.name);
    this.lowerNames = new Set(tables.map((t) => t.name.toLowerCase()));
    this.hasSchemas = tables.some((t) => t.schema !== null);
  }

  get size(): number {
    return this.byKey.size;
  }

  all(): SchemaTable[] {
    return [...this.byKey.values()];
  }

  get(schema: string | null, table: string): SchemaTable | undefined {
    return this.byKey.get(qualifiedName(this.hasSchemas ? schema : null, table));
  }

  named(name: string): SchemaTable[] {
    return this.byName.get(name) ?? [];
  }

  private fuzzyTargets(batch: SchemaTable[], opts: RelationshipScopeOptions): SchemaTable[] {
    const names = [...this.byName.keys()];
    const picked = new Map<string, SchemaTable>();
    for (const t of batch) picked.set(qualifiedName(t.schema, t.name), t);
    let chars = 0;

    function add(target: SchemaTable, required: boolean): void {
      const key = qualifiedName(target.schema, target.name);
      if (picked.has(key)) return;
      const compact = compactTable(target);
      const size = estimateDBMLChars([compact]);
      if (!required && chars + size > opts.charBudget) return;
      picked.set(key, compact);
      chars += size;
    }

    const ranked: CandidateHit[] = [];
    for (const t of batch) {
      for (const column of unresolvedForeignKeyColumns(t, this.lowerNames)) {
        const hits = search(stem(column), names, { threshold: FUZZY_MIN_SCORE, returnMatchData: true }).slice(0, opts.perColumn);
        hits.forEach((hit, rank) => ranked.push({ name: hit.item, score: hit.score, best: rank === 0 }));
      }
    }
    for (const hit of ranked.filter((h) => h.best)) for (const target of this.named(hit.name)) add(target, true);
    for (const hit of ranked.sort((a, b) => b.score - a.score)) for (const target of this.named(hit.name)) add(target, false);
    return [...picked.values()];
  }

  relationshipScope(batch: SchemaTable[], opts: RelationshipScopeOptions): SchemaTable[] {
    const all = this.all();
    if (estimateDBMLChars(all) <= opts.charBudget) return all;
    return this.fuzzyTargets(batch, opts);
  }
}
