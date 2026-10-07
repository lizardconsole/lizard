"use client";

import type { ChildrenProps } from "@/lib/types";
import { createContext, useContext } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { AuthUser, Role } from "@/lib/auth/public-user";
import { ME_QUERY_KEY } from "@/lib/query-keys";

export type { AuthUser, Role };

interface AuthValue {
  user: AuthUser | null;
  loading: boolean;
  isAdmin: boolean;
  isTeamEditor: boolean;
  isTeamManager: boolean;
  refresh(): void;
}

const AuthContext = createContext<AuthValue>({
  user: null,
  loading: true,
  isAdmin: false,
  isTeamEditor: false,
  isTeamManager: false,
  refresh: () => {},
});

interface SessionResponse {
  user: AuthUser | null;
}

export function AuthProvider({ children }: ChildrenProps) {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery<SessionResponse>({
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
  const teamRoles = user?.teams.map((team) => team.role) ?? [];
  return (
    <AuthContext.Provider
      value={{
        user,
        loading: isLoading,
        isAdmin: user?.role === "admin",
        isTeamEditor: teamRoles.includes("editor"),
        isTeamManager: teamRoles.includes("manager"),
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
