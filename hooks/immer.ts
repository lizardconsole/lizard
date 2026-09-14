import { useCallback, useState as useReactState } from "react";
import { produce, type Draft } from "immer";

export function useState<T>(initial: T | (() => T)): [T, (recipe: (draft: Draft<T>) => void) => void] {
  const [state, setState] = useReactState(initial);

  const update = useCallback((recipe: (draft: Draft<T>) => void) => {
    setState((prev) => produce(prev, recipe));
  }, []);

  return [state, update];
}
