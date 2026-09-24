import { useEffect, useRef, useState } from "react";
import { useQuery, type QueryKey } from "@tanstack/react-query";

export interface UseUndoOptions<T> {
  queryKey: QueryKey;
  queryFn: () => Promise<T[]>;
  enabled?: boolean;
}

export function useUndo<T>({ queryKey, queryFn, enabled = true }: UseUndoOptions<T>): [T | undefined, () => void] {
  const { data: items } = useQuery({ queryKey, queryFn, enabled });
  const [data, setData] = useState<T>();
  const indexRef = useRef(0);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const resetKey = JSON.stringify(queryKey);
  useEffect(() => {
    indexRef.current = 0;
    setData(undefined);
  }, [resetKey]);

  function undo() {
    const nextIndex = indexRef.current + 1;
    const item = itemsRef.current?.[nextIndex];
    if (item === undefined) return;
    indexRef.current = nextIndex;
    setData(item);
  }

  return [data, undo];
}
