export type QueryParams = Record<string, string | string[] | null | undefined>;

export type RawQueryParams = Record<string, string | string[] | undefined>;

export type QueryParamType = typeof Boolean | typeof Number | typeof String | typeof Array;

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

export function search(params: QueryParams, base?: string | URLSearchParams): string {
  const qs = stringify(params, base);
  return qs ? `?${qs}` : "";
}
