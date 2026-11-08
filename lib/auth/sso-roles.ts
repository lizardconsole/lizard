import type { TeamRole } from "./store";
import { ADMIN_TEAM } from "./admin-team";

const ROLE_RANK: Record<TeamRole, number> = { reader: 0, editor: 1, manager: 2 };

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
  if (value === ADMIN_TEAM) return { team: ADMIN_TEAM, role: "manager" };
  const split = value.lastIndexOf(":");
  if (split <= 0) return null;
  const team = value.slice(0, split).trim();
  const role = value.slice(split + 1).trim();
  if (!team || !isTeamRole(role)) return null;
  return { team, role: team === ADMIN_TEAM ? "manager" : role };
}

export interface RoleClaim {
  teams: Map<string, TeamRole>;
  invalid: string[];
}

export function parseRoleClaim(claim: unknown): RoleClaim {
  const teams = new Map<string, TeamRole>();
  const invalid: string[] = [];
  for (const value of roleClaimValues(claim)) {
    const parsed = parseRole(value);
    if (!parsed) {
      invalid.push(value);
      continue;
    }
    const current = teams.get(parsed.team);
    if (!current || ROLE_RANK[parsed.role] > ROLE_RANK[current]) teams.set(parsed.team, parsed.role);
  }
  return { teams, invalid };
}
