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
