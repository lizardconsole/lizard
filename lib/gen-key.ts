export const SCOPE_PREF_KEY = "ai.scope";

export type KeyInput = string | false | null | undefined | KeyInput[];

function flattenKey(parts: KeyInput[]): string[] {
  return parts.flatMap((p) => (Array.isArray(p) ? flattenKey(p) : p ? [p] : []));
}

export function genKey(...parts: KeyInput[]): string {
  return flattenKey(parts).join(".").toLowerCase();
}
