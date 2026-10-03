"use client";

import { useEffect, useRef, useState } from "react";

const BOTTOM_THRESHOLD_PX = 80;

function scrollToBottom(el: HTMLElement): void {
  el.scrollTop = el.scrollHeight;
}

function isNearBottom(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= BOTTOM_THRESHOLD_PX;
}

export function useScrollToLatest<T extends HTMLElement>(key: unknown) {
  const [el, setEl] = useState<T | null>(null);
  const stuckToBottom = useRef(true);

  useEffect(() => {
    if (!el) return;
    const onScroll = () => {
      stuckToBottom.current = isNearBottom(el);
    };
    const content = el.firstElementChild;
    const observer = new ResizeObserver(() => {
      if (stuckToBottom.current) scrollToBottom(el);
    });
    el.addEventListener("scroll", onScroll, { passive: true });
    if (content) observer.observe(content);
    return () => {
      el.removeEventListener("scroll", onScroll);
      observer.disconnect();
    };
  }, [el]);

  useEffect(() => {
    if (!el) return;
    stuckToBottom.current = true;
    scrollToBottom(el);
  }, [el, key]);

  return setEl;
}
