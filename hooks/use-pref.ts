import { useQuery, useQueryClient } from "@tanstack/react-query";
import { request } from "@/lib/request";
import { userPrefKey, userConnPrefKey } from "@/lib/query-keys";

export function usePref<T>(key: string, defaultValue: T): [T, (next: T) => void, boolean] {
  const qc = useQueryClient();
  const { data: pref = defaultValue, isPending } = useQuery<T>({
    queryKey: userPrefKey(key),
    queryFn: () => request<T | null>("/api/prefs", { params: { key } }).then((v) => v ?? defaultValue),
    staleTime: Infinity,
  });
  const setPref = (next: T) => {
    qc.setQueryData(userPrefKey(key), next);
    request.post("/api/prefs", { key, value: next }).catch(() => {});
  };
  return [pref, setPref, isPending];
}

export function useConnPref<T>(
  connectionId: string,
  key: string,
  defaultValue: T,
  opts: { enabled?: boolean } = {},
): [T, (next: T) => void] {
  const enabled = opts.enabled ?? true;
  const qc = useQueryClient();
  const { data: pref = defaultValue } = useQuery<T>({
    queryKey: userConnPrefKey(connectionId, key),
    queryFn: () =>
      request<T | null>("/api/conn-prefs", { params: { connectionId, key } }).then((v) => v ?? defaultValue),
    staleTime: Infinity,
    enabled,
  });

  const setPref = (next: T) => {
    qc.setQueryData(userConnPrefKey(connectionId, key), next);
    if (!enabled) return;
    request.post("/api/conn-prefs", { connectionId, key, value: next }).catch(() => {});
  };

  return [pref, setPref];
}
