"use client";

import { useEffect, useRef } from "react";

// One AbortController per "thing currently running" for a single trigger
// (Ask, Run, Generate — one user-initiated action per component instance).

export function useSignal() {
  const ref = useRef<AbortController | null>(null);
  useEffect(() => () => ref.current?.abort(), []);
  function create() {
    ref.current?.abort();
    ref.current = new AbortController();
    return ref.current.signal;
  }
  create.abort = () => ref.current?.abort();

  return create;
}
