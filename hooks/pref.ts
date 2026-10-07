import type { EnabledOptions } from "@/lib/types/options";
import { useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { request } from "@/lib/request";
import { userPrefKey, userConnPrefKey } from "@/lib/query-keys";

function useSupersedingSignal() {
  const ref = useRef<AbortController | null>(null);
  return () => {
    ref.current?.abort();
    ref.current = new AbortController();
    return ref.current.signal;
  };
}

export function usePref<T>(key: string, defaultValue: T): [T, (next: T) => void, boolean] {
  const qc = useQueryClient();
  const writeSignal = useSupersedingSignal();
  const { data: pref = defaultValue, isPending } = useQuery<T>({
    queryKey: userPrefKey(key),
    queryFn: ({ signal }) => request<T | null>("/api/prefs", { params: { key }, signal }).then((v) => v ?? defaultValue),
    staleTime: Infinity,
  });
  const setPref = (next: T) => {
    qc.setQueryData(userPrefKey(key), next);
    request.post("/api/prefs", { key, value: next }, { signal: writeSignal() }).catch(() => {});
  };
  return [pref, setPref, isPending];
}

export function useConnPref<T>(connectionId: string, key: string, defaultValue: T, opts: EnabledOptions = {}): [T, (next: T) => void] {
  const enabled = opts.enabled ?? true;
  const qc = useQueryClient();
  const writeSignal = useSupersedingSignal();
  const { data: pref = defaultValue } = useQuery<T>({
    queryKey: userConnPrefKey(connectionId, key),
    queryFn: ({ signal }) =>
      request<T | null>("/api/conn-prefs", { params: { connection: connectionId, key }, signal }).then((v) => v ?? defaultValue),
    staleTime: Infinity,
    enabled,
  });

  const setPref = (next: T) => {
    qc.setQueryData(userConnPrefKey(connectionId, key), next);
    if (!enabled) return;
    request.post("/api/conn-prefs", { connectionId, key, value: next }, { signal: writeSignal() }).catch(() => {});
  };

  return [pref, setPref];
}
