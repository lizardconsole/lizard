"use client";

import { useEffect, useRef } from "react";

// Scrolls a container to the bottom whenever `key` changes — e.g. a chat-
// style list where new content appends at the end and should stay in view
// instead of leaving the scroll position wherever it was.
export function useScrollToLatest<T extends HTMLElement>(key: unknown) {
  const ref = useRef<T>(null);

  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [key]);

  return ref;
}
