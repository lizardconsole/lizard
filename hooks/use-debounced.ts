import { useEffect, useState } from "react";

// Returns `value`, but delayed by `delayMs` after the last change — for
// feeding search-as-you-type input into a query key without firing a
// request on every keystroke.
export function useDebounced<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}
