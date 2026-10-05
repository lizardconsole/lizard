import type { User, TeamRoleRef } from "@/lib/auth/store";

export type Role = "admin" | "user";

export interface AuthUser {
  id: string;
  email: string;
  name: string | null;
  role: Role;
  teams: TeamRoleRef[];
}

export function publicUser(user: User, teams: TeamRoleRef[] = []): AuthUser {
  return { id: user.id, email: user.email, name: user.name, role: user.role, teams };
}
