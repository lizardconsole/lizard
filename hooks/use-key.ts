"use client";

import { useEffect, useRef } from "react";

interface UseKeyOptions {
  // Cmd on Mac, Ctrl elsewhere — the ⌘/Ctrl+key convention, not a literal
  // metaKey-only check.
  meta?: boolean;
  enabled?: boolean;
  // Capture phase runs before any bubble-phase listener anywhere below it,
  // including a Base UI Popover/Dialog's own Escape-to-dismiss handler
  // (which calls stopPropagation from a document-level bubble listener) —
  // needed when this key must fire even while such a component is open.
  capture?: boolean;
}

// A ref holds the latest handler so callers can pass a fresh inline closure
// every render without tearing down and re-adding the listener each time.
export function useKey(key: string, handler: () => void, options: UseKeyOptions = {}): void {
  const { meta = false, enabled = true, capture = false } = options;
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!enabled) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== key) return;
      if (meta !== (e.metaKey || e.ctrlKey)) return;
      e.preventDefault();
      handlerRef.current();
    }
    window.addEventListener("keydown", onKeyDown, capture);
    return () => window.removeEventListener("keydown", onKeyDown, capture);
  }, [key, meta, enabled, capture]);
}
