// State that lives in the query string.
//
// Writing straight to the URL on every keystroke re-renders the route subtree
// and drops characters, so writes are debounced and the typed value is held
// locally until the URL catches up. Params are written as a group: two
// debounced single-key writes would race, and the loser would revert the winner.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { stringify, type QueryParams } from "@/lib/query-string";

// A param is a string in the URL no matter what — the constructor just says
// how to read and write it (`{ edit: Boolean }`, same idea as a web
// component's `properties`), so a caller doesn't hand-roll `=== "true"` at
// every call site. Unset (absent, or written back to its falsy value) is the
// only way to represent "off"/zero — there's no separate empty-vs-unset state.
export type QueryParamType = typeof Boolean | typeof Number | typeof String;

type ParamValue<T> = T extends typeof Boolean ? boolean : T extends typeof Number ? number : string;

function decode<T extends QueryParamType | undefined>(type: T, raw: string): ParamValue<T> {
  if (type === Boolean) return (raw === "true") as ParamValue<T>;
  if (type === Number) return (raw === "" ? 0 : Number(raw) || 0) as ParamValue<T>;
  return raw as ParamValue<T>;
}

function encode(type: QueryParamType | undefined, value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (type === Boolean) return value ? "true" : null;
  if (type === Number) return Number.isFinite(value as number) && value !== 0 ? String(value) : null;
  return (value as string) || null;
}

// `debounceMs` of 0 writes immediately — right for anything set by a click
// (a chip, a link) rather than typed. `types` is optional and only needed for
// keys that aren't plain strings; a key missing from it reads/writes as a
// string, same as before this existed.
export function useQueryParams<K extends string, T extends Partial<Record<K, QueryParamType>> = Record<never, never>>(
  keys: readonly K[],
  debounceMs = 0,
  types?: T,
): [{ [P in K]: ParamValue<T[P]> }, (patch: Partial<{ [P in K]: ParamValue<T[P]> | null }>) => void] {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [pending, setPending] = useState<QueryParams>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // `set` stays referentially stable across renders (deps are just
  // router/debounceMs, as before typing existed) — a ref lets it see the
  // latest `types` without becoming a new function every render.
  const typesRef = useRef(types);
  typesRef.current = types;

  const resolvedRaw = keys.map((key) => (key in pending ? pending[key] || "" : (searchParams.get(key) ?? "")));
  // Keyed on the values themselves, so the returned object keeps its identity
  // until one of them actually changes. Constructors aren't JSON-serializable
  // (JSON.stringify drops function values), so the signature uses `.name`
  // instead of stringifying `types` directly.
  const signature = JSON.stringify(resolvedRaw) + "|" + keys.map((k) => types?.[k]?.name ?? "").join(",");
  const values = useMemo(
    () =>
      Object.fromEntries(keys.map((key, i) => [key, decode(types?.[key], resolvedRaw[i])])) as {
        [P in K]: ParamValue<T[P]>;
      },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [keys.join(","), signature],
  );

  // Once the URL agrees, stop overriding it — otherwise back/forward and plain
  // links could never change a param the user had touched.
  useEffect(() => {
    setPending((p) => {
      const next: QueryParams = {};
      let settled = false;
      for (const [key, value] of Object.entries(p)) {
        if ((value || null) === searchParams.get(key)) settled = true;
        else next[key] = value;
      }
      return settled ? next : p;
    });
  }, [searchParams]);

  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  const set = useCallback(
    (patch: Partial<{ [P in K]: ParamValue<T[P]> | null }>) => {
      const encoded: QueryParams = {};
      for (const [key, value] of Object.entries(patch)) {
        encoded[key] = encode(typesRef.current?.[key as K], value);
      }
      setPending((p) => ({ ...p, ...encoded }));
      if (timer.current) clearTimeout(timer.current);
      // Merged into the live URL at write time, never a snapshot from when the
      // write was scheduled — anything changed in between would be rolled back.
      const write = () =>
        router.replace(`?${stringify(encoded, window.location.search)}`, {
          scroll: false,
        });
      if (debounceMs <= 0) write();
      else timer.current = setTimeout(write, debounceMs);
    },
    [router, debounceMs],
  );

  return [values, set];
}
