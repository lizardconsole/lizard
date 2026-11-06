import type { User, TeamRoleRef } from "@/lib/auth/store";

export interface AuthUser extends User {
  teams: TeamRoleRef[];
}

export function publicUser(user: User, teams: TeamRoleRef[] = []): AuthUser {
  return { ...user, teams };
}
