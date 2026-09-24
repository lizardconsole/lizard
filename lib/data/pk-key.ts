export function canonicalPkKey(pk: Record<string, unknown>): string {
  const keys = Object.keys(pk).sort();
  return JSON.stringify(keys.map((k) => [k, pk[k] == null ? null : String(pk[k])]));
}
