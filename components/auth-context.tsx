"use client";

import { createContext, useContext } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { AuthUser, Role } from "@/lib/auth/public-user";
import { ME_QUERY_KEY } from "@/lib/query-keys";

export type { AuthUser, Role };

interface AuthValue {
  user: AuthUser | null;
  loading: boolean;
  isAdmin: boolean;
  isEditor: boolean; // admin, or editor/manager on at least one team
  isManager: boolean; // admin, or manager on at least one team
  refresh: () => void;
}

const AuthContext = createContext<AuthValue>({
  user: null,
  loading: true,
  isAdmin: false,
  isEditor: false,
  isManager: false,
  refresh: () => {},
});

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
        isManager: user?.role === "admin" || !!user?.teams.some((t) => t.role === "manager"),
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

export function canManage(user: AuthUser | null, isAdmin: boolean, ownerId: string | null | undefined): boolean {
  return isAdmin || (!!user && user.id === ownerId);
}
