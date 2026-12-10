"use client";

import { useEffect, useState } from "react";

export function useControllableState<T>(controlledValue: T | undefined, defaultValue: T): [T, (next: T) => void] {
  const [state, setState] = useState(controlledValue ?? defaultValue);

  useEffect(() => {
    if (controlledValue !== undefined) setState(controlledValue);
  }, [controlledValue]);

  function setValue(next: T) {
    if (controlledValue === undefined) setState(next);
  }

  return [state, setValue];
}

export function useOnceWhen(when: boolean, key: unknown, run: () => void): void {
  const [ranFor, setRanFor] = useState<string | null>(null);
  const serialized = JSON.stringify(key);
  if (!when) {
    if (ranFor !== null) setRanFor(null);
    return;
  }
  if (ranFor !== serialized) {
    setRanFor(serialized);
    run();
  }
}
