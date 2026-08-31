export const SCOPE_PREF_KEY = "ai.scope";

export function prefKey(...segments: string[]): string {
  return segments.filter(Boolean).join(".").toLowerCase();
}

export function aiScopedPrefKey(name: string, connectionIds: string[], schemas: string[]): string {
  return prefKey("ai", name, connectionIds.toSorted().join(","), schemas.toSorted().join(","));
}
