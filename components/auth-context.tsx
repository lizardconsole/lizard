"use client";

import { createContext, useContext } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

export type Role = "admin" | "editor" | "viewer";
export interface AuthUser {
  id: string;
  email: string;
  name: string | null;
  role: Role;
}

interface AuthValue {
  user: AuthUser | null;
  loading: boolean;
  isAdmin: boolean;
  isEditor: boolean; // admin or editor
  refresh: () => void;
}

const AuthContext = createContext<AuthValue>({
  user: null,
  loading: true,
  isAdmin: false,
  isEditor: false,
  refresh: () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery<{ user: AuthUser | null }>({
    queryKey: ["me"],
    queryFn: async () => {
      const res = await fetch("/api/auth/me");
      if (!res.ok) return { user: null };
      return res.json();
    },
    retry: false,
    staleTime: 30_000,
  });
  const user = data?.user ?? null;
  return (
    <AuthContext.Provider
      value={{
        user,
        loading: isLoading,
        isAdmin: user?.role === "admin",
        isEditor: user?.role === "admin" || user?.role === "editor",
        refresh: () => qc.invalidateQueries({ queryKey: ["me"] }),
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
