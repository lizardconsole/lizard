import { useQuery, useQueryClient } from "@tanstack/react-query";
import { request } from "@/lib/api-client";
import { userPrefKey, userConnPrefKey } from "@/lib/query-keys";

// A useState-shaped pair backed by a server-side pref (lib/metadata/store.ts's
// getUserPref/setUserPref, app/api/prefs/route.ts) instead of localStorage —
// follows the user across devices. No separate local state: the query cache
// already IS the state (qc.setQueryData both updates it and synchronously
// notifies this same useQuery), so mirroring it into a second useState would
// just be two copies that could drift.
//
// Reads whatever's already in the query cache first (a page can prefetch
// userPrefKey(key) server-side — see app/(app)/ai/page.tsx for the pattern —
// so there's no loading flash), falling back to a live fetch otherwise.
// `defaultValue` is what a caller gets before anything's ever been saved.
export function usePref<T>(key: string, defaultValue: T): [T, (next: T) => void] {
  const qc = useQueryClient();
  const { data: pref = defaultValue } = useQuery<T>({
    queryKey: userPrefKey(key),
    queryFn: () => request<T | null>("/api/prefs", { params: { key } }).then((v) => v ?? defaultValue),
    staleTime: Infinity,
  });

  const setPref = (next: T) => {
    qc.setQueryData(userPrefKey(key), next);
    request.post("/api/prefs", { key, value: next }).catch(() => {
      /* best-effort — a failed save just means next load falls back to the
         previous value, same as any other client-side preference write. */
    });
  };

  return [pref, setPref];
}

// The connection-scoped sibling of usePref — same shape, backed by
// getUserConnPref/setUserConnPref (app/api/conn-prefs/route.ts) instead.
//
// `enabled: false` (e.g. no connection picked yet — Rules of Hooks means the
// caller can't just skip calling this) disables the query entirely and makes
// writes a no-op beyond the local cache update, so nothing is ever fetched
// or saved against an empty/placeholder connectionId.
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
    request.post("/api/conn-prefs", { connectionId, key, value: next }).catch(() => {
      /* best-effort — see usePref above. */
    });
  };

  return [pref, setPref];
}
