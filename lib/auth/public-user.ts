import type { User, TeamRoleRef } from "@/lib/auth/store";

export interface AuthUser {
  id: string;
  email: string;
  name: string | null;
  isAdmin: boolean;
  sso: boolean;
  teams: TeamRoleRef[];
}

export function publicUser(user: User, teams: TeamRoleRef[] = []): AuthUser {
  return { id: user.id, email: user.email, name: user.name, isAdmin: user.isAdmin, sso: user.sso, teams };
}
