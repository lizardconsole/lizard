"use client";

import { useEffect, useRef } from "react";

interface UseKeyOptions {
  meta?: boolean;
  enabled?: boolean;
  capture?: boolean;
  ignoreInEditable?: boolean;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT";
}

export function useKey(key: string, handler: () => void, options: UseKeyOptions = {}): void {
  const { meta = false, enabled = true, capture = false, ignoreInEditable = false } = options;
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!enabled) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== key) return;
      if (meta !== (e.metaKey || e.ctrlKey)) return;
      if (ignoreInEditable && isEditableTarget(e.target)) return;
      e.preventDefault();
      if (capture) e.stopPropagation();
      handlerRef.current();
    }
    window.addEventListener("keydown", onKeyDown, capture);
    return () => window.removeEventListener("keydown", onKeyDown, capture);
  }, [key, meta, enabled, capture, ignoreInEditable]);
}
