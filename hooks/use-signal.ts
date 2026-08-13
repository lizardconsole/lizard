"use client";

import { useEffect, useRef } from "react";

// One AbortController per "thing currently running" for a single trigger
// (Ask, Run, Generate — one user-initiated action per component instance).
// Call `signal()` at the moment a request fires: it aborts whatever this
// same hook started previously (a superseded run must not keep executing
// against the database once nobody's waiting on it) and hands back a fresh
// AbortSignal — AbortSignal is one-shot, so a fresh one is unavoidable per
// request. `abort()` cancels explicitly (a visible Stop button) without
// starting anything new. Also aborts on unmount.
export function useSignal(): [() => AbortSignal, () => void] {
  const ref = useRef<AbortController | null>(null);

  useEffect(() => () => ref.current?.abort(), []);

  function create() {
    ref.current?.abort();
    ref.current = new AbortController();
    return ref.current.signal;
  }

  const abort = () => ref.current?.abort();

  return [create, abort];
}
