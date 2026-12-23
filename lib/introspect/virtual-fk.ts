import picomatch from "picomatch";
import type { VirtualFk } from "@/lib/types";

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

export function matchesSchema(pattern: string | null, schema: string | null): boolean {
  if (pattern === null || schema === null) return pattern === schema;
  return matchesGlob(pattern, schema);
}

export function isPattern(s: string | null): boolean {
  return s !== null && picomatch.scan(s).isGlob;
}

export function vfkMatchesSource(v: VirtualFk, connectionId: string, schema: string | null, table: string): boolean {
  return v.fromConnection === connectionId && matchesSchema(v.fromSchema, schema) && matchesGlob(v.fromTable, table);
}

export function resolveToSchema(v: VirtualFk, sourceSchema: string | null): string | null {
  return v.toSchema === SAME_SCHEMA ? sourceSchema : v.toSchema;
}

export function vfkSummary(v: VirtualFk, toConnectionName: (id: string) => string): string {
  const pairs = v.pairs.map((p) => `${p.from} = ${p.to}`).join(", ");
  const consts = v.constants
    .map((c) => {
      const tbl = c.side === "source" ? v.fromTable : v.toTable;
      return `${tbl}.${c.toColumn}='${c.value}'`;
    })
    .join(", ");
  const target = [toConnectionName(v.toConnection), v.toSchema, v.toTable].filter(Boolean).join(".");
  return [`${target} ON ${pairs}`, consts ? `WHERE ${consts}` : "", v.joinHint ? `HINT: ${v.joinHint}` : ""].filter(Boolean).join(" ");
}
