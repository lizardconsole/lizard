import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { stringify, type QueryParams, type QueryParamType } from "@/lib/query-string";

export type { QueryParamType };

type ParamValue<T> = T extends typeof Boolean
  ? boolean
  : T extends typeof Number
    ? number
    : T extends typeof Array
      ? string[]
      : string;

function decode<T extends QueryParamType | undefined>(
  type: T,
  raw: string | string[] | null | undefined,
): ParamValue<T> {
  if (type === Array) return (Array.isArray(raw) ? raw : raw ? [raw] : []) as ParamValue<T>;
  const single = Array.isArray(raw) ? (raw[0] ?? "") : (raw ?? "");
  if (type === Boolean) return (single === "true") as ParamValue<T>;
  if (type === Number) return (single === "" ? 0 : Number(single) || 0) as ParamValue<T>;
  return single as ParamValue<T>;
}

function encode(type: QueryParamType | undefined, value: unknown): string | string[] | null {
  if (value === null || value === undefined || value === "") return null;
  if (type === Array) return Array.isArray(value) && value.length ? value : null;
  if (type === Boolean) return value ? "true" : null;
  if (type === Number) return Number.isFinite(value as number) && value !== 0 ? String(value) : null;
  return String(value);
}

function rawEquals(value: string | string[] | null | undefined, urlValues: string[]): boolean {
  if (Array.isArray(value)) {
    if (value.length !== urlValues.length) return false;
    return value.every((v, i) => v === urlValues[i]);
  }
  return (value || null) === (urlValues[0] ?? null);
}

export function useQueryParams<K extends string, T extends Partial<Record<K, QueryParamType>> = Record<never, never>>(
  keys: readonly K[],
  debounceMs = 0,
  types?: T,
): [{ [P in K]: ParamValue<T[P]> }, (patch: Partial<{ [P in K]: ParamValue<T[P]> | null }>) => void] {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [pending, setPending] = useState<QueryParams>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typesRef = useRef(types);
  typesRef.current = types;

  const resolvedRaw = keys.map((key) => {
    if (key in pending) return pending[key] ?? (types?.[key] === Array ? [] : "");
    return types?.[key] === Array ? searchParams.getAll(key) : (searchParams.get(key) ?? "");
  });

  const signature = JSON.stringify(resolvedRaw) + "|" + keys.map((k) => types?.[k]?.name ?? "").join(",");
  const values = useMemo(
    () =>
      Object.fromEntries(keys.map((key, i) => [key, decode(types?.[key], resolvedRaw[i])])) as {
        [P in K]: ParamValue<T[P]>;
      },
    [keys.join(","), signature],
  );

  useEffect(() => {
    setPending((p) => {
      const next: QueryParams = {};
      let settled = false;
      for (const [key, value] of Object.entries(p)) {
        if (rawEquals(value, searchParams.getAll(key))) settled = true;
        else next[key] = value;
      }
      return settled ? next : p;
    });
  }, [searchParams]);

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  function set(patch: Partial<{ [P in K]: ParamValue<T[P]> | null }>) {
    const encoded: QueryParams = {};
    for (const [key, value] of Object.entries(patch)) {
      encoded[key] = encode(typesRef.current?.[key as K], value);
    }
    setPending((p) => ({ ...p, ...encoded }));
    if (timer.current) clearTimeout(timer.current);

    function write() {
      const search = typeof window !== "undefined" ? window.location.search : searchParams.toString();
      const qs = stringify(encoded, search);
      router.replace(qs ? `?${qs}` : window.location.pathname, { scroll: false });
    }

    if (debounceMs <= 0) write();
    else timer.current = setTimeout(write, debounceMs);
  }

  return [values, set];
}
