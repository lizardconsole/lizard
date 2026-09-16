"use client";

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
    enabled: enabled ?? true,
    staleTime: Infinity,
  });

  function setPref(prefKey: string, value: unknown) {
    if (!enabled) return;
    qc.setQueryData<Record<string, unknown>>(key, (old) => ({ ...old, [prefKey]: value }));
    request.post("/api/table-prefs", { connectionId, schema, table, key: prefKey, value }).catch(() => {
      qc.invalidateQueries({ queryKey: key });
    });
  }

  return [data ?? {}, setPref, data !== undefined || isError] as const;
}
