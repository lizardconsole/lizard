"use client";

import { useEffect } from "react";

// Scopes Ctrl/Cmd+A to one element's content instead of the whole page —
// for read-only rendered content (highlighted code, a preview pane, ...)
// that isn't a real form control and so has no native "select just my
// text" behavior the way an <input>/<textarea> would get for free.
// The element needs `tabIndex` set so it can actually receive the keydown.
export function useSelectAllWithin(ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key !== "a") return;
      e.preventDefault();
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    };

    el.addEventListener("keydown", handleKeyDown);
    return () => el.removeEventListener("keydown", handleKeyDown);
  }, [ref]);
}
