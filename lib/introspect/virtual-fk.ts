import picomatch from "picomatch";
import type { TableInfo, VirtualFk } from "@/lib/types";

export const SAME_SCHEMA = "$schema";

const matcherCache = new Map<string, (value: string) => boolean>();
function matcherFor(pattern: string): (value: string) => boolean {
  let m = matcherCache.get(pattern);
  if (!m) {
    m = picomatch(pattern, { dot: true });
    matcherCache.set(pattern, m);
  }
  return m;
}

export function matchesGlob(pattern: string, value: string): boolean {
  return pattern === value || matcherFor(pattern)(value);
}

export function isPattern(s: string): boolean {
  return picomatch.scan(s).isGlob;
}

export function vfkMatchesSource(v: VirtualFk, connectionId: string, schema: string, table: string): boolean {
  return v.fromConnection === connectionId && matchesGlob(v.fromSchema, schema) && matchesGlob(v.fromTable, table);
}

export function resolveToSchema(v: VirtualFk, sourceSchema: string): string {
  return v.toSchema === SAME_SCHEMA ? sourceSchema : v.toSchema;
}

export interface IncomingVirtualFk {
  fromTable: string;
  vfk: VirtualFk;
}

export function incomingVirtualForeignKeys(
  virtualFks: VirtualFk[],
  connectionId: string,
  schema: string,
  tableName: string,
  schemaTables: TableInfo[],
): IncomingVirtualFk[] {
  const result: IncomingVirtualFk[] = [];
  for (const t of schemaTables) {
    if (t.name === tableName) continue;
    for (const v of virtualFks) {
      if (!vfkMatchesSource(v, connectionId, schema, t.name)) continue;
      if (v.toConnection === connectionId && resolveToSchema(v, schema) === schema && v.toTable === tableName) {
        result.push({ fromTable: t.name, vfk: v });
      }
    }
  }
  return result;
}

export function vfkDisplayColumn(v: VirtualFk): string | undefined {
  return v.pairs[0]?.from;
}

export function vfkTargetColumn(v: VirtualFk): string | undefined {
  return v.pairs[0]?.to;
}

export function vfkSummary(v: VirtualFk, toConnectionName: (id: string) => string): string {
  const pairs = v.pairs.map((p) => `${p.from} = ${p.to}`).join(", ");
  const consts = v.constants
    .map((c) => {
      const tbl = c.side === "source" ? v.fromTable : v.toTable;
      return `${tbl}.${c.toColumn}='${c.value}'`;
    })
    .join(", ");
  const target = `${toConnectionName(v.toConnection)}.${v.toSchema}.${v.toTable}`;
  return [`${target} ON ${pairs}`, consts ? `WHERE ${consts}` : "", v.joinHint ? `HINT: ${v.joinHint}` : ""]
    .filter(Boolean)
    .join(" ");
}
