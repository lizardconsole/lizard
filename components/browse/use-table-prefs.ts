"use client";

// Generic per-user, per-table preference blob (view type, group-by, ...),
// persisted server-side (see /api/table-prefs) so it survives reloads and
// follows the user across devices/browsers. New preferences are just new
// keys read/written through this same hook — no new table/route needed.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { request } from "@/lib/request";

export function useTablePrefs(connectionId: string | undefined, schema: string | undefined, table: string) {
  const qc = useQueryClient();
  const enabled = !!connectionId && !!schema && !!table;
  const key = ["table-prefs", connectionId, schema, table];

  const { data, isError } = useQuery<Record<string, unknown>>({
    queryKey: key,
    queryFn: () =>
      request<Record<string, unknown>>("/api/table-prefs", {
        params: { connectionId: connectionId!, schema: schema!, table },
      }),
    enabled,
    staleTime: Infinity,
  });

  function setPref(prefKey: string, value: unknown) {
    if (!enabled) return;
    qc.setQueryData<Record<string, unknown>>(key, (old) => ({ ...old, [prefKey]: value }));
    request.post("/api/table-prefs", { connectionId, schema, table, key: prefKey, value }).catch(() => {
      qc.invalidateQueries({ queryKey: key });
    });
  }

  // `data === undefined` while the initial fetch is still in flight (or
  // hasn't started, e.g. connectionId not resolved yet) — callers that apply
  // a saved value exactly once on load need to wait for this instead of just
  // checking the defaulted `{}`, or they race the fetch and misfire before
  // the real value ever arrives.
  // `isError` counts as settled too: a caller gating a fetch on this must not
  // wait forever because a preference failed to load.
  return [data ?? {}, setPref, data !== undefined || isError] as const;
}
