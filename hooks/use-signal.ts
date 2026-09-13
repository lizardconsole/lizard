"use client";

import { useEffect, useRef } from "react";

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
