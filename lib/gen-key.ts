export const SCOPE_PREF_KEY = "ai.scope";

export type KeyInput = string | false | null | undefined | KeyInput[];

function flattenKey(parts: KeyInput[]): string[] {
  return parts.flatMap((p) => (Array.isArray(p) ? flattenKey(p) : p ? [p] : []));
}

function keySegment(part: KeyInput): string {
  if (!Array.isArray(part)) return part ? part.toLowerCase() : "";
  return flattenKey(part).toSorted().join(",").toLowerCase();
}

export function genKey(...parts: KeyInput[]): string {
  return parts.map(keySegment).filter(Boolean).join(".");
}
