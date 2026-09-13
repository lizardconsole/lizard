import type { User, TeamRole } from "@/lib/auth/store";

export type Role = "admin" | "user";

export interface AuthUser {
  id: string;
  email: string;
  name: string | null;
  role: Role;
  teams: { id: string; role: TeamRole }[];
}

export function publicUser(user: User, teams: { id: string; role: TeamRole }[] = []): AuthUser {
  return { id: user.id, email: user.email, name: user.name, role: user.role, teams };
}
