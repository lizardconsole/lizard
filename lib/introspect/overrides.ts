import type { TableInfo, TableOverride, ColumnOverride } from "@/lib/types";
import { effectiveKey, hasColumn } from "./heuristics";
import { matchesGlob } from "./virtual-fk";

function nameScore(pattern: string | null, value: string | null): number {
  if (pattern === value) return 10_000;
  if (pattern === null || value === null) return -1;
  if (matchesGlob(pattern, value)) return pattern.replace(/[*?]/g, "").length;
  return -1;
}

interface OverridePattern {
  schema: string | null;
  table: string;
}

function overrideScore(pattern: OverridePattern, schema: string | null, table: string): number {
  const sc = nameScore(pattern.schema, schema);
  if (sc < 0) return -1;
  const tc = nameScore(pattern.table, table);
  if (tc < 0) return -1;
  return sc + tc;
}

export function chosenKey(table: TableInfo, override: TableOverride | null): string[] {
  if (effectiveKey(table).length > 0) return [];
  const chosen = override?.primaryKey ?? [];
  return chosen.every((name) => hasColumn(table, name)) ? chosen : [];
}

export function resolveTableOverride(
  all: TableOverride[],
  connectionId: string,
  schema: string | null,
  table: string,
): TableOverride | null {
  let best: TableOverride | null = null;
  let bestScore = -1;
  for (const o of all) {
    if (o.connectionId !== connectionId) continue;
    const sc = overrideScore(o, schema, table);
    if (sc > bestScore) {
      best = o;
      bestScore = sc;
    }
  }
  return best;
}

export function resolveColumnOverrides(
  all: ColumnOverride[],
  connectionId: string,
  schema: string | null,
  table: string,
): ColumnOverride[] {
  const byCol = new Map<string, { o: ColumnOverride; score: number }>();
  for (const o of all) {
    if (o.connectionId !== connectionId) continue;
    const sc = overrideScore(o, schema, table);
    if (sc < 0) continue;
    const cur = byCol.get(o.column);
    if (!cur || sc > cur.score) byCol.set(o.column, { o, score: sc });
  }
  return [...byCol.values()].map((v) => v.o);
}
