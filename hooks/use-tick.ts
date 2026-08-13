import { useEffect, useRef } from "react";

// Like use-interval's useInterval, but also fires once immediately (on mount,
// or whenever delayMs flips from null to a number) instead of waiting a full
// delayMs before the first call — the shape a poller wants ("check now, then
// keep checking"), not a plain repeating timer. Always calls the latest
// callback (via a ref), so callers don't need to memoize it. Pass null to
// pause — the timer is cleared and no calls happen while paused.
export function useTick(callback: () => void, delayMs: number | null) {
  const savedCallback = useRef(callback);
  savedCallback.current = callback;

  useEffect(() => {
    if (delayMs === null) return;
    savedCallback.current();
    const id = setInterval(() => savedCallback.current(), delayMs);
    return () => clearInterval(id);
  }, [delayMs]);
}
