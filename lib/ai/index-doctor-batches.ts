import type { Panel } from "@/lib/types";

export interface QueryGroup {
  id: string;
  sql: string;
  panels: Panel[];
}

export interface QueryBatchLimits {
  maxQueries: number;
  maxChars: number;
}

function normalizeSql(sql: string): string {
  return sql.replace(/\s+/g, " ").trim().replace(/;+$/, "").trim();
}

export function groupPanelQueries(panels: Panel[]): QueryGroup[] {
  const groups = new Map<string, QueryGroup>();
  for (const panel of panels) {
    const sql = panel.spec.query.sql.trim();
    const key = normalizeSql(sql);
    if (!key) continue;
    const group = groups.get(key);
    if (group) group.panels.push(panel);
    else groups.set(key, { id: `q${groups.size + 1}`, sql, panels: [panel] });
  }
  return [...groups.values()];
}

export function batchQueryGroups(groups: QueryGroup[], { maxQueries, maxChars }: QueryBatchLimits): QueryGroup[][] {
  const batches: QueryGroup[][] = [];
  let current: QueryGroup[] = [];
  let chars = 0;
  for (const group of groups) {
    const size = group.sql.length;
    if (current.length > 0 && (current.length >= maxQueries || chars + size > maxChars)) {
      batches.push(current);
      current = [];
      chars = 0;
    }
    current.push(group);
    chars += size;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}
