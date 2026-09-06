import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { stringify, type QueryParams, type QueryParamType } from "@/lib/query-string";
import { decode, encode, rawEquals, type ParamValue } from "@/lib/query-param-encoders";
import { signature } from "@/lib/utils";

type PendingState = Record<string, string[] | null>;

export function useQueryParams<K extends string, T extends Partial<Record<K, QueryParamType>> = Record<never, never>>(
  keys: readonly K[],
  debounceMs = 0,
  types?: T,
): [{ [P in K]: ParamValue<T[P]> }, (patch: Partial<{ [P in K]: ParamValue<T[P]> | null }>) => void, boolean] {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [pending, setPending] = useState<PendingState>({});
  const [isPending, startTransition] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typesRef = useRef(types);
  typesRef.current = types;

  const resolvedRaw = keys.map((key) => (key in pending ? (pending[key] ?? []) : searchParams.getAll(key)));

  const sig = signature(
    resolvedRaw,
    keys.map((k) => types?.[k]?.name ?? ""),
  );
  const values = useMemo(
    () =>
      Object.fromEntries(keys.map((key, i) => [key, decode(types?.[key], resolvedRaw[i])])) as {
        [P in K]: ParamValue<T[P]>;
      },
    [keys.join(","), sig],
  );

  useEffect(() => {
    setPending((p) => {
      const next: PendingState = {};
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
    const pendingPatch: PendingState = {};
    const encoded: QueryParams = {};
    for (const [key, value] of Object.entries(patch)) {
      const raw = encode(typesRef.current?.[key as K], value);
      pendingPatch[key] = raw;
      encoded[key] = raw;
    }
    setPending((p) => ({ ...p, ...pendingPatch }));
    if (timer.current) clearTimeout(timer.current);

    function write() {
      const search = typeof window !== "undefined" ? window.location.search : searchParams.toString();
      const qs = stringify(encoded, search);
      startTransition(() => {
        router.replace(qs ? `?${qs}` : window.location.pathname, { scroll: false });
      });
    }

    if (debounceMs <= 0) write();
    else timer.current = setTimeout(write, debounceMs);
  }

  return [values, set, isPending];
}
