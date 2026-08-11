import { useCallback, useState } from "react";

// A useState that persists to localStorage under `key` — for user-level UI
// preferences (panel collapse, last-picked tab) that should survive a
// reload but have no business on the server. Reads lazily on first render
// so there's no SSR/hydration mismatch to guard against.
export function useLocalStorage<T>(key: string, defaultValue: T): [T, (value: T | ((prev: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => {
    if (typeof window === "undefined") return defaultValue;
    try {
      const stored = window.localStorage.getItem(key);
      return stored === null ? defaultValue : (JSON.parse(stored) as T);
    } catch {
      return defaultValue;
    }
  });

  const set = useCallback(
    (next: T | ((prev: T) => T)) => {
      setValue((prev) => {
        const resolved = typeof next === "function" ? (next as (prev: T) => T)(prev) : next;
        try {
          window.localStorage.setItem(key, JSON.stringify(resolved));
        } catch {
          /* ignore — e.g. localStorage disabled/full */
        }
        return resolved;
      });
    },
    [key],
  );

  return [value, set];
}
