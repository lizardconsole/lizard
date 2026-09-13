"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export function useRequireAccess(allowed: boolean, { loading, fallback }: { loading: boolean; fallback: string }) {
  const router = useRouter();
  useEffect(() => {
    if (loading || allowed) return;
    router.replace(fallback);
  }, [loading, allowed, fallback, router]);
}
