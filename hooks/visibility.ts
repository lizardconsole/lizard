"use client";

import { useEffect, useEffectEvent, useState } from "react";

function pageVisible(): boolean {
  return typeof document === "undefined" || !document.hidden;
}

export function usePageVisible(onChange?: (visible: boolean) => void, hiddenAfterMs = 0): boolean {
  const [visible, setVisible] = useState(pageVisible);
  const notify = useEffectEvent((next: boolean) => onChange?.(next));

  useEffect(() => {
    let reported = pageVisible();
    let timer: ReturnType<typeof setTimeout> | undefined;

    function report(next: boolean) {
      if (reported === next) return;
      reported = next;
      setVisible(next);
      notify(next);
    }

    function update() {
      clearTimeout(timer);
      if (pageVisible()) report(true);
      else timer = setTimeout(() => report(false), hiddenAfterMs);
    }

    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [hiddenAfterMs]);

  return visible;
}
