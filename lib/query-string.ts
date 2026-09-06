// Query params as a plain object. A null/undefined/empty value (or an empty
// array) removes the key, which is what "unset" means for every param in
// this app — there is no meaningful `?q=` with nothing after it. An array
// value becomes one repeated key (?tags=a&tags=b), not a joined string.
export type QueryParams = Record<string, string | string[] | null | undefined>;

// Merge `params` into `base` and render the result. Returns no leading "?" —
// an empty result must not become a bare "?", so the caller decides.
export function stringify(params: QueryParams, base?: string | URLSearchParams): string {
  const q = new URLSearchParams(base);
  for (const [key, value] of Object.entries(params)) {
    q.delete(key);
    if (Array.isArray(value)) {
      for (const v of value) q.append(key, v);
    } else if (value) {
      q.set(key, value);
    }
  }
  return q.toString();
}

// The same merge as a ready-to-append suffix: "?a=1", or "" when nothing is set.
export function search(params: QueryParams, base?: string | URLSearchParams): string {
  const qs = stringify(params, base);
  return qs ? `?${qs}` : "";
}
