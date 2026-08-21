"use client";

import { createContext, useContext } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { AuthUser, Role } from "@/lib/auth/public-user";
import { ME_QUERY_KEY } from "@/lib/query-keys";

// Re-exported so the many client components that already import these from
// here keep working; the definitions live in lib/auth/public-user so the
// server can share them (see the note there).
export type { AuthUser, Role };

interface AuthValue {
  user: AuthUser | null;
  // False from the very first render under the authenticated layout, because
  // the cache is already populated by then (see below) — so the gates that
  // check this show their real content immediately instead of flashing a
  // skeleton while /api/auth/me is in flight. It stays meaningful for the
  // refetch that a refresh() invalidation triggers.
  loading: boolean;
  isAdmin: boolean;
  isEditor: boolean; // admin, or editor/manager on at least one team
  refresh: () => void;
}

const AuthContext = createContext<AuthValue>({
  user: null,
  loading: true,
  isAdmin: false,
  isEditor: false,
  refresh: () => {},
});

// No initialUser prop: the authenticated layout already seeds this exact key
// into the dehydrated state it hands to <HydrationBoundary>, and React Query
// hydrates cache-miss queries *during that boundary's own render* (the
// hydrate() call sits in its useMemo, not a useEffect) — so by the time this
// child renders, ["me"] is in the cache and the query resolves from it
// without firing. Passing the user down as a prop as well would be a second
// mechanism doing the same job, and would drift the moment one changed.
//
// The consequence to keep in mind: this component is only correct under a
// boundary that hydrated ME_QUERY_KEY. Mounted anywhere else it still works,
// but it falls back to fetching /api/auth/me on mount.
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery<{ user: AuthUser | null }>({
    queryKey: ME_QUERY_KEY,
    queryFn: async () => {
      const res = await fetch("/api/auth/me");
      if (!res.ok) return { user: null };
      return res.json();
    },
    retry: false,
    // Hydrated data arrives with the dehydrated dataUpdatedAt, so this window
    // is what stops an immediate background refetch on mount. It still lets a
    // later remount re-check a session that may have expired since.
    staleTime: 30_000,
  });
  const user = data?.user ?? null;
  return (
    <AuthContext.Provider
      value={{
        user,
        loading: isLoading,
        isAdmin: user?.role === "admin",
        isEditor: user?.role === "admin" || !!user?.teams.some((t) => t.role === "editor" || t.role === "manager"),
        refresh: () => qc.invalidateQueries({ queryKey: ME_QUERY_KEY }),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}

// A resource's owner, or an admin, may manage it (edit/delete) — the check
// repeated at every "can this user touch this specific row" gate (comments,
// saved views). A plain function, not a hook, since these gates live inside
// list .map() callbacks where hooks can't be called — call useAuth() once at
// the top of the component and pass its user/isAdmin through.
export function canManage(user: AuthUser | null, isAdmin: boolean, ownerId: string | null | undefined): boolean {
  return isAdmin || (!!user && user.id === ownerId);
}
