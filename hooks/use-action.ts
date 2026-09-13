"use client";

import { useRef, useState } from "react";
import { useSignal } from "@/hooks/use-signal";

export function useAction<TVars = void, TData = unknown>(fn: (data: TVars, signal: AbortSignal) => Promise<TData>) {
  const signal = useSignal();
  const [pending, setPending] = useState(false);
  const latest = useRef(0);

  async function run(data: TVars) {
    const id = ++latest.current;
    setPending(true);
    try {
      return await fn(data, signal());
    } finally {
      if (latest.current === id) setPending(false);
    }
  }

  run.abort = signal.abort;
  run.pending = pending;

  return run;
}
