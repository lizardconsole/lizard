// Resolve table/column overrides for a concrete schema.table, honouring schema
// and table patterns alike. Precedence: an exact schema+table match always
// beats a pattern; among patterns the most specific (most non-wildcard
// characters) wins. Schema and table specificity are scored the same way and
// summed, so naming the table (`tenant_*`.`users`) outranks naming only the
// schema (`tenant_1`.`*`) — the one that mentions the table is the more
// deliberate configuration.
import type { TableOverride, ColumnOverride } from "@/lib/types";
import { matchesGlob } from "./virtual-fk";

// -1 = no match; higher = better. An exact name scores far above any pattern.
function nameScore(pattern: string, value: string): number {
  if (pattern === value) return 10_000;
  if (matchesGlob(pattern, value)) return pattern.replace(/[*?]/g, "").length;
  return -1;
}

// Combined specificity of one override row, or -1 when it doesn't apply at
// all. Scoring the table too is what keeps this deterministic: with only the
// schema scored, an exact-table row and a `*` row in the same schema tied, and
// the winner came down to whichever the (unordered) SQLite scan returned first.
function overrideScore(pattern: { schema: string; table: string }, schema: string, table: string): number {
  const sc = nameScore(pattern.schema, schema);
  if (sc < 0) return -1;
  const tc = nameScore(pattern.table, table);
  if (tc < 0) return -1;
  return sc + tc;
}

export function resolveTableOverride(
  all: TableOverride[],
  connectionId: string,
  schema: string,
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

// One effective override per column (best-scoring wins per column).
export function resolveColumnOverrides(
  all: ColumnOverride[],
  connectionId: string,
  schema: string,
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
