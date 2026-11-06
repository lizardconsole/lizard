"use client";

import { useCallback, useEffect, useRef, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

export function useCurrentLocation(): string {
  const pathname = usePathname();
  const qs = useSearchParams().toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

const REDIRECT_BASE = "http://lizard.invalid";

function safeRedirect(target: string | null | undefined, fallback: string): string {
  if (!target?.startsWith("/")) return fallback;
  const url = URL.parse(target, REDIRECT_BASE);
  return url && url.origin === REDIRECT_BASE ? `${url.pathname}${url.search}${url.hash}` : fallback;
}

export function withSearchParam(path: string, key: string, value: string): string {
  const url = new URL(path, window.location.origin);
  url.searchParams.set(key, value);
  return `${url.pathname}${url.search}${url.hash}`;
}

export function useRedirectTarget(fallback: string, param = "redirect"): string {
  return safeRedirect(useSearchParams().get(param), fallback);
}

export function useRedirect(param = "redirect") {
  const router = useRouter();
  const raw = useSearchParams().get(param);
  const [pending, startTransition] = useTransition();
  const resolveRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!pending && resolveRef.current) {
      resolveRef.current();
      resolveRef.current = null;
    }
  }, [pending]);

  return useCallback(
    (fallback: string) =>
      new Promise<void>((resolve) => {
        resolveRef.current = resolve;
        startTransition(() => router.push(safeRedirect(raw, fallback)));
      }),
    [router, raw, startTransition],
  );
}
