import { useCallback, useState as useReactState } from "react";
import { enableMapSet, produce, type Draft } from "immer";

enableMapSet();

export function useState<T>(initial: T | (() => T)): [T, (recipe: (draft: Draft<T>) => void) => void] {
  const [state, setState] = useReactState(initial);

  const update = useCallback((recipe: (draft: Draft<T>) => void) => {
    setState((prev) => produce(prev, recipe));
  }, []);

  return [state, update];
}
