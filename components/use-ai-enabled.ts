"use client";

// Whether any AI provider is actually configured (API key present) — gates
// every AI entry point (Ask AI quick link/tab, dashboard panel's AI tab) so
// a deployment with no key shows a plain multi-database console instead of
// buttons guaranteed to error. Only changes on a server restart with
// different env vars, not during a session, hence the long staleTime.
import { useQuery } from "@tanstack/react-query";

export function useAiEnabled(): boolean {
  const { data } = useQuery<{ enabled: boolean }>({
    queryKey: ["ai-enabled"],
    queryFn: async () => (await fetch("/api/ai/status")).json(),
    staleTime: Infinity,
  });
  // Hide by default until confirmed — never flash the button then yank it.
  return data?.enabled ?? false;
}
