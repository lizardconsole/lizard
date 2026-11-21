import type { User, TeamRoleRef } from "@/lib/auth/store";

export interface AuthUser extends User {
  teams: TeamRoleRef[];
}

export interface StoredUser extends User {
  passwordHash?: string;
}

export function publicUser(user: StoredUser, teams: TeamRoleRef[] = []): AuthUser {
  const { passwordHash: _passwordHash, ...rest } = user;
  return { ...rest, teams };
}
