import { useEffect, useRef } from "react";

export type TimeoutCallback = () => void;

export interface TimeoutOptions {
  delay: number;
  enabled?: boolean;
}

export function useTimeout(callback: TimeoutCallback, { delay, enabled = true }: TimeoutOptions): void {
  const savedCallback = useRef(callback);
  savedCallback.current = callback;

  useEffect(() => {
    if (!enabled) return;
    const id = setTimeout(() => savedCallback.current(), delay);
    return () => clearTimeout(id);
  }, [delay, enabled]);
}
