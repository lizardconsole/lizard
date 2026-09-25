import { useEffect, useRef, useState } from "react";
import { useQuery, type QueryKey } from "@tanstack/react-query";

export type UndoQueryFn<T> = (ctx: { signal: AbortSignal }) => Promise<T[]>;
export interface UndoOptions {
  enabled?: boolean;
}

export function useUndo<T>(
  queryFn: UndoQueryFn<T>,
  queryKey: QueryKey,
  { enabled = true }: UndoOptions = {},
): [T | undefined, () => void] {
  const { data: items } = useQuery({ queryKey, queryFn, enabled });
  const [data, setData] = useState<T>();
  const indexRef = useRef(-1);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  const resetKey = JSON.stringify(queryKey);
  useEffect(() => {
    indexRef.current = -1;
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
