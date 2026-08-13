"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

// Redirects away once auth has resolved and `allowed` is false — the "wait
// for the user to load, then bounce to a fallback" guard that used to be
// copy-pasted per page (settings tabs, dashboard settings, schema edit).
export function useRequireAccess(allowed: boolean, { loading, fallback }: { loading: boolean; fallback: string }) {
  const router = useRouter();
  useEffect(() => {
    if (loading || allowed) return;
    router.replace(fallback);
  }, [loading, allowed, fallback, router]);
}
