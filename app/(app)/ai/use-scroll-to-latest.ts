"use client";

import { useEffect, useRef } from "react";

export function useScrollToLatest<T extends HTMLElement>(key: unknown) {
  const ref = useRef<T>(null);

  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [key]);

  return ref;
}
