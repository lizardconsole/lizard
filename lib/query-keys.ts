// React Query keys that both the server and the browser need to name.
//
// The authenticated layout seeds these caches during its server render (see
// app/(app)/layout.tsx), so the key can no longer live only inside the client
// hook that reads it — a mismatch between the two spellings would not fail a
// build, it would just silently re-fetch on boot and quietly undo the reason
// the seeding exists. One definition, imported by both sides.
export const ME_QUERY_KEY = ["me"] as const;


// Every connection query hangs off this prefix so one invalidate after a
// connection mutation drops the lists and the by-name entries together.
export const CONNECTIONS_QUERY_KEY = ["connections"] as const;

// Tags are sorted into the key so ["prod","eu"] and ["eu","prod"] share one
// cache entry — they select the same rows.
export const connectionListKey = (term: string, tags: string[], limit: number) =>
  [...CONNECTIONS_QUERY_KEY, "list", term, [...tags].sort(), limit] as const;

export const connectionByNameKey = (name: string) => [...CONNECTIONS_QUERY_KEY, "by-name", name] as const;

export const DASHBOARDS_QUERY_KEY = ["dashboards"] as const;

export const dashboardListKey = (q: string, limit: number | null, pinnedOnly: boolean) =>
  [...DASHBOARDS_QUERY_KEY, q, limit, pinnedOnly] as const;
