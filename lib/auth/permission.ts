import "server-only";
import type { Access, TeamRole, User } from "@/lib/auth/store";
import { canRead, canWrite, exists, listTeamRolesForUser } from "@/lib/auth/store";
import { AuthError, currentUser } from "@/lib/auth/session";
import { getConnection } from "@/lib/metadata/store";
import { statement } from "@/lib/metadata/db";

interface TeamMemberRoleRow {
  role: TeamRole;
}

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
    const row = await statement(
      "SELECT tm.role FROM team_members tm JOIN teams t ON t.id = tm.team_id WHERE t.name = ? AND tm.user_id = ? LIMIT 1",
    ).get<TeamMemberRoleRow>(teamName, user.id);
    if (!hasTeamRole(row?.role ?? null, role)) {
      throw new AuthError(`Requires ${role} access in team "${teamName}"`, 403);
    }
    return user;
  }

  export async function teamById(teamId: string, role: TeamRole): Promise<User> {
    const user = await permission();
    if (user.isAdmin) return user;
    const row = await statement("SELECT role FROM team_members WHERE team_id = ? AND user_id = ? LIMIT 1").get<TeamMemberRoleRow>(
      teamId,
      user.id,
    );
    if (!hasTeamRole(row?.role ?? null, role)) {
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

  export async function metadata(idOrName: string): Promise<User> {
    const user = await permission();
    const conn = await getConnection(idOrName);
    if (!conn) throw new AuthError(`Unknown connection: ${idOrName}`, 404);
    if (user.isAdmin) return user;
    const allowed = await exists(
      `SELECT 1 FROM team_connections tc JOIN team_members tm ON tm.team_id = tc.team_id
       WHERE tm.user_id = ? AND tc.connection_id = ?
         AND (tm.role = 'manager' OR (tc.access = 'write' AND tm.role = 'editor')) LIMIT 1`,
      user.id,
      conn.id,
    );
    if (!allowed) {
      throw new AuthError(`Editing "${idOrName}" requires the manager role on a team with this connection, or write access`, 403);
    }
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
