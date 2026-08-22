// The subset of a User that is safe to hand to the browser, and the one
// mapping that produces it.
//
// Lives in lib/ rather than in components/auth-context so the server can
// import it without pulling a "use client" module into a server layout: the
// root authenticated layout resolves the user during render and seeds it into
// the React Query cache, and /api/auth/me returns the same shape for the
// refresh path. Both go through publicUser(), so a field added to User is
// never accidentally exposed by one caller and not the other.
import type { User, TeamRole } from "@/lib/auth/store";

export type Role = "admin" | "user";

export interface AuthUser {
  id: string;
  email: string;
  name: string | null;
  role: Role;
  // The caller (server-side) fetches this via listTeamRolesForUser — kept as
  // a parameter rather than queried in here so this file stays a pure
  // mapping with no DB dependency of its own (see the file-level comment).
  teams: { id: string; role: TeamRole }[];
}

export function publicUser(user: User, teams: { id: string; role: TeamRole }[] = []): AuthUser {
  return { id: user.id, email: user.email, name: user.name, role: user.role, teams };
}
