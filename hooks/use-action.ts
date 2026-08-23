"use client";

import { useRef, useState } from "react";
import { useSignal } from "@/hooks/use-signal";

// One in-flight call per instance — calling run() again aborts whatever the
// previous call was doing (see useSignal). Fine for a single button (Run,
// Generate, ...); don't share one instance across a list of rows each with
// their own action, or triggering row B cancels row A's still-running call.
// Give each row its own useAction instead.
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
