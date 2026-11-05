import type { Access, TeamRole, User } from "@/lib/auth/store";
import { canRead, canWrite, listTeamRolesForUser, teamRoleById, teamRoleByName } from "@/lib/auth/store";
import { AuthError, currentUser } from "@/lib/auth/session";
import { getConnection } from "@/lib/metadata/store";

const ROLE_RANK: Record<TeamRole, number> = { reader: 0, editor: 1, manager: 2 };

export function hasTeamRole(actual: TeamRole | null, required: TeamRole): boolean {
  return actual !== null && ROLE_RANK[actual] >= ROLE_RANK[required];
}

export async function permission(): Promise<User> {
  const user = await currentUser();
  if (!user) throw new AuthError("Not authenticated", 401);
  return user;
}

export namespace permission {
  export async function admin(): Promise<User> {
    const user = await permission();
    if (!user.isAdmin) throw new AuthError("Admin access required", 403);
    return user;
  }

  export async function team(teamName: string, role: TeamRole): Promise<User> {
    const user = await permission();
    if (user.isAdmin) return user;
    if (!hasTeamRole(await teamRoleByName(teamName, user.id), role)) {
      throw new AuthError(`Requires ${role} access in team "${teamName}"`, 403);
    }
    return user;
  }

  export async function teamById(teamId: string, role: TeamRole): Promise<User> {
    const user = await permission();
    if (user.isAdmin) return user;
    if (!hasTeamRole(await teamRoleById(teamId, user.id), role)) {
      throw new AuthError(`Requires ${role} access in this team`, 403);
    }
    return user;
  }

  export async function anyTeam(role: TeamRole): Promise<User> {
    const user = await permission();
    if (user.isAdmin) return user;
    if (!(await listTeamRolesForUser(user.id)).some((t) => hasTeamRole(t.role, role))) {
      throw new AuthError(`Requires ${role} access in a team`, 403);
    }
    return user;
  }

  export async function connection(idOrName: string, access: Access = "read"): Promise<User> {
    const user = await permission();
    const conn = await getConnection(idOrName);
    if (!conn) throw new AuthError(`Unknown connection: ${idOrName}`, 404);
    const allowed = access === "write" ? await canWrite(user, conn.id) : await canRead(user, conn.id);
    if (!allowed) throw new AuthError(`You do not have ${access} access to "${idOrName}"`, 403);
    return user;
  }

  export async function connections(names: string[]): Promise<User> {
    const user = await permission();
    for (const name of names) {
      const conn = await getConnection(name);
      if (!conn) throw new AuthError(`Unknown connection: ${name}`, 404);
      if (!(await canRead(user, conn.id))) throw new AuthError(`You do not have read access to "${name}"`, 403);
    }
    return user;
  }
}
