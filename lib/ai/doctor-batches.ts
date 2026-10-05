import { range } from "@/lib/utils";
import { search } from "fast-fuzzy";
import type { ConnectionCatalog, TableInfo, TableOverride } from "@/lib/types";
import { estimateDbmlChars, dbmlTableKey } from "@/lib/introspect/dbml";
import { resolveTableOverride } from "@/lib/introspect/overrides";

export interface DoctorBatch {
  id: string;
  tables: TableInfo[];
}

const FK_SUFFIX_RE = /[_-]?[iI][dD]$/;
const BARE_ID_RE = /^[_-]?[iI][dD]$/;
const FUZZY_MIN_SCORE = 0.6;

interface RelationshipScopeOptions {
  charBudget: number;
  perColumn: number;
}

export function allTables(catalog: ConnectionCatalog): TableInfo[] {
  return catalog.schemas.flatMap((s) => s.tables);
}

export function batchTables(tables: TableInfo[], size: number): DoctorBatch[] {
  const step = Math.max(1, size);
  return range(0, Math.ceil(tables.length / step)).map((i) => ({
    id: `b${i + 1}`,
    tables: tables.slice(i * step, i * step + step),
  }));
}

export function unlabelledTables(tables: TableInfo[], overrides: TableOverride[], connectionId: string): TableInfo[] {
  return tables.filter((t) => !resolveTableOverride(overrides, connectionId, t.schema, t.name)?.label);
}

export function unresolvedForeignKeyColumns(table: TableInfo): string[] {
  const declared = new Set(table.foreignKeys.flatMap((fk) => fk.columns));
  return table.columns.filter((c) => !declared.has(c.name) && FK_SUFFIX_RE.test(c.name) && !BARE_ID_RE.test(c.name)).map((c) => c.name);
}

function stem(column: string): string {
  return column.replace(FK_SUFFIX_RE, "").replace(/[_-]+/g, " ").trim();
}

export class TableIndex {
  private readonly byKey = new Map<string, TableInfo>();
  private readonly byName: Map<string, TableInfo[]>;

  constructor(tables: TableInfo[]) {
    for (const t of tables) this.byKey.set(dbmlTableKey(t.schema, t.name), t);
    this.byName = Map.groupBy(tables, (t) => t.name);
  }

  get size(): number {
    return this.byKey.size;
  }

  all(): TableInfo[] {
    return [...this.byKey.values()];
  }

  get(schema: string, table: string): TableInfo | undefined {
    return this.byKey.get(dbmlTableKey(schema, table));
  }

  named(name: string): TableInfo[] {
    return this.byName.get(name) ?? [];
  }

  private fuzzyTargets(batch: TableInfo[], perColumn: number): TableInfo[] {
    const names = [...this.byName.keys()];
    const picked = new Map<string, TableInfo>();
    for (const t of batch) picked.set(dbmlTableKey(t.schema, t.name), t);
    for (const t of batch) {
      for (const column of unresolvedForeignKeyColumns(t)) {
        const hits = search(stem(column), names, { threshold: FUZZY_MIN_SCORE }).slice(0, perColumn);
        for (const name of hits) {
          for (const target of this.named(name)) picked.set(dbmlTableKey(target.schema, target.name), target);
        }
      }
    }
    return [...picked.values()];
  }

  relationshipScope(batch: TableInfo[], opts: RelationshipScopeOptions): TableInfo[] {
    const all = this.all();
    if (estimateDbmlChars(all) <= opts.charBudget) return all;
    return this.fuzzyTargets(batch, opts.perColumn);
  }
}
