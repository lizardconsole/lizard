"use client";

// State that lives in the query string.
//
// Writing straight to the URL on every keystroke re-renders the route subtree
// and drops characters, so writes are debounced and the typed value is held
// locally until the URL catches up. Params are written as a group: two
// debounced single-key writes would race, and the loser would revert the winner.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { stringify, type QueryParams } from "@/lib/query-string";

// `debounceMs` of 0 writes immediately — right for anything set by a click
// (a chip, a link) rather than typed.
export function useQueryParams<K extends string>(
  keys: readonly K[],
  debounceMs = 0,
): [Record<K, string>, (patch: Partial<Record<K, string | null>>) => void] {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [pending, setPending] = useState<QueryParams>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const resolved = keys.map((key) => (key in pending ? pending[key] || "" : (searchParams.get(key) ?? "")));
  // Keyed on the values themselves, so the returned object keeps its identity
  // until one of them actually changes.
  const signature = JSON.stringify(resolved);
  const values = useMemo(
    () => Object.fromEntries(keys.map((key, i) => [key, resolved[i]])) as Record<K, string>,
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
    (patch: Partial<Record<K, string | null>>) => {
      setPending((p) => ({ ...p, ...patch }));
      if (timer.current) clearTimeout(timer.current);
      // Merged into the live URL at write time, never a snapshot from when the
      // write was scheduled — anything changed in between would be rolled back.
      const write = () =>
        router.replace(`?${stringify(patch as QueryParams, window.location.search)}`, {
          scroll: false,
        });
      if (debounceMs <= 0) write();
      else timer.current = setTimeout(write, debounceMs);
    },
    [router, debounceMs],
  );

  return [values, set];
}
