"use client";

import { useEffect, useState } from "react";
import { useIsFetching } from "@tanstack/react-query";

const START_GRACE_MS = 1_500;
const IDLE_TIMEOUT_MS = 2_000;

function whenIdle(callback: () => void): () => void {
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(callback, { timeout: IDLE_TIMEOUT_MS });
    return () => window.cancelIdleCallback(id);
  }
  const timer = setTimeout(callback, IDLE_TIMEOUT_MS);
  return () => clearTimeout(timer);
}

export function usePrefetchWhenIdle(): boolean {
  const fetching = useIsFetching({ queryKey: ["panel"] });
  const [started, setStarted] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (fetching > 0) setStarted(true);
  }, [fetching]);

  useEffect(() => {
    if (started) return;
    const timer = setTimeout(() => setStarted(true), START_GRACE_MS);
    return () => clearTimeout(timer);
  }, [started]);

  useEffect(() => {
    if (ready || !started || fetching > 0) return;
    return whenIdle(() => setReady(true));
  }, [ready, started, fetching]);

  return ready;
}
