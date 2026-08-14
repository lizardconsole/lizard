import { useCallback, useEffect, useRef } from "react";

// Debounces a callback rather than a value — for firing a side effect
// (a search-driven state update in a parent, say) at most once per
// `delayMs` of inactivity, without needing a value + useEffect pair.
export function useDebounceFn<A extends unknown[]>(fn: (...args: A) => void, delayMs: number): (...args: A) => void {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  return useCallback(
    (...args: A) => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => fnRef.current(...args), delayMs);
    },
    [delayMs],
  );
}
