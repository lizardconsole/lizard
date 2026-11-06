import type { TeamRole } from "./store";
import { ADMIN_TEAM } from "./admin-team";

const ROLE_RANK: Record<TeamRole, number> = { reader: 0, editor: 1, manager: 2 };

const DEFAULT_ROLE: TeamRole = "reader";

function isTeamRole(value: string): value is TeamRole {
  return value in ROLE_RANK;
}

export function roleClaimValues(claim: unknown): string[] {
  const values: unknown[] = Array.isArray(claim) ? claim : [claim];
  return values
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim())
    .filter(Boolean);
}

interface ParsedRole {
  team: string;
  role: TeamRole;
}

function parseRole(value: string): ParsedRole | null {
  const split = value.lastIndexOf(":");
  const suffix =
    split >= 0
      ? value
          .slice(split + 1)
          .trim()
          .toLowerCase()
      : "";
  const hasRole = isTeamRole(suffix);
  const team = (hasRole ? value.slice(0, split) : value).trim().toLowerCase();
  if (!team) return null;
  if (team === ADMIN_TEAM) return { team, role: "manager" };
  return { team, role: hasRole ? suffix : DEFAULT_ROLE };
}

export function parseRoleClaim(claim: unknown): Map<string, TeamRole> {
  const teams = new Map<string, TeamRole>();
  for (const value of roleClaimValues(claim)) {
    const parsed = parseRole(value);
    if (!parsed) continue;
    const current = teams.get(parsed.team);
    if (!current || ROLE_RANK[parsed.role] > ROLE_RANK[current]) teams.set(parsed.team, parsed.role);
  }
  return teams;
}
