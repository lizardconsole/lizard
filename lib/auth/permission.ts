import "server-only";
import type { Access, TeamRole, User } from "@/lib/auth/store";
import type { AppRole } from "@/lib/types/app";
import { headers } from "next/headers";
import { countAppRequest } from "@/lib/auth/app-request-limit";
import { getAppUser, parseAppCredentials } from "@/lib/auth/apps";
import { listTeamRolesForUser, readableConnectionIds } from "@/lib/auth/store";
import { variableConnections } from "@/lib/dashboard-variables";
import { AuthError, currentUser } from "@/lib/auth/session";
import { getConnection } from "@/lib/metadata/store";
import type { ExpressionBuilder, ExpressionWrapper, SqlBool } from "kysely";
import { db } from "@/lib/metadata";
import type { Database as MetadataSchema } from "@/lib/metadata/schema";
import type { Dashboard, DashboardPermission, DashboardVariable } from "@/lib/types";

const ROLE_RANK: Record<TeamRole, number> = { reader: 0, editor: 1, manager: 2 };

export function hasTeamRole(actual: TeamRole | null, required: TeamRole): boolean {
  return actual !== null && ROLE_RANK[actual] >= ROLE_RANK[required];
}

export type DashboardAccess = "view" | "edit" | "manage";

const DASHBOARD_ACCESS_ROLE: Record<DashboardAccess, TeamRole> = { view: "reader", edit: "editor", manage: "manager" };

const FULL_DASHBOARD_PERMISSIONS: DashboardPermission[] = ["edit", "manage"];

export type DashboardPermissionChecker = (dashboard: Pick<Dashboard, "ownerId" | "teams">) => DashboardPermission[];

function appAllows(user: User, required: TeamRole): boolean {
  if (!user.app) return true;
  return required !== "manager" && hasTeamRole(user.app.role, required);
}

async function holdsTeamRole(user: User, role: TeamRole): Promise<boolean> {
  if (user.isAdmin || user.app?.ownerIsAdmin) return true;
  return (await listTeamRolesForUser(user.id)).some((t) => hasTeamRole(t.role, role));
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
    const row = await db()
      .selectFrom("team_members as tm")
      .innerJoin("teams as t", "t.id", "tm.team_id")
      .select("tm.role")
      .where("t.name", "=", teamName)
      .where("tm.user_id", "=", user.id)
      .limit(1)
      .executeTakeFirst();
    if (!hasTeamRole(row?.role ?? null, role)) {
      throw new AuthError(`Requires ${role} access in team "${teamName}"`, 403);
    }
    return user;
  }

  export async function teamById(teamId: string, role: TeamRole): Promise<User> {
    const user = await permission();
    if (user.isAdmin) return user;
    const row = await db()
      .selectFrom("team_members")
      .select("role")
      .where("team_id", "=", teamId)
      .where("user_id", "=", user.id)
      .limit(1)
      .executeTakeFirst();
    if (!hasTeamRole(row?.role ?? null, role)) {
      throw new AuthError(`Requires ${role} access in this team`, 403);
    }
    return user;
  }

  export async function anyTeam(role: TeamRole): Promise<User> {
    const user = await permission();
    if (!(await can.role(user, role))) throw new AuthError(`Requires ${role} access in a team`, 403);
    return user;
  }

  export async function app(role: AppRole): Promise<User> {
    const user = await permission();
    if (role === "reader" || (await holdsTeamRole(user, role))) return user;
    throw new AuthError(`You need the ${role} role on a team to give it to an app`, 403);
  }

  export namespace app {
    export async function signIn(): Promise<User> {
      const credentials = parseAppCredentials((await headers()).get("authorization"));
      const user = credentials && (await getAppUser(credentials));
      if (!user) throw new AuthError("Not authenticated", 401);
      await countAppRequest(credentials.appId);
      return user;
    }
  }

  export function granted(
    eb: ExpressionBuilder<MetadataSchema, "connections">,
    userId: string,
    access: Access,
  ): ExpressionWrapper<MetadataSchema, "connections", SqlBool> {
    return eb.exists(
      eb
        .selectFrom("team_connections")
        .innerJoin("team_members", "team_members.team_id", "team_connections.team_id")
        .select("team_connections.team_id")
        .whereRef("team_connections.connection_id", "=", "connections.id")
        .where("team_members.user_id", "=", userId)
        .$if(access === "write", (qb) =>
          qb.where("team_connections.access", "=", "write").where("team_members.role", "in", ["editor", "manager"]),
        ),
    );
  }

  async function hasGrant(user: User, connectionId: string, access: Access): Promise<boolean> {
    if (user.isAdmin) return true;
    if (user.app) return access === "read" && user.app.connections.includes(connectionId);
    const row = await db()
      .selectFrom("connections")
      .select("connections.id")
      .where("connections.id", "=", connectionId)
      .where((eb) => granted(eb, user.id, access))
      .executeTakeFirst();
    return !!row;
  }

  export namespace can {
    export async function view(user: User, userId: string): Promise<boolean> {
      if (user.isAdmin || user.id === userId) return true;
      const shared = await db()
        .selectFrom("team_members as target")
        .innerJoin("team_members as mine", "mine.team_id", "target.team_id")
        .select("target.team_id")
        .where("target.user_id", "=", userId)
        .where("mine.user_id", "=", user.id)
        .where("mine.role", "=", "manager")
        .limit(1)
        .executeTakeFirst();
      return !!shared;
    }

    export function read(user: User, connectionId: string): Promise<boolean> {
      return hasGrant(user, connectionId, "read");
    }

    export function write(user: User, connectionId: string): Promise<boolean> {
      return hasGrant(user, connectionId, "write");
    }

    export async function role(user: User, required: TeamRole): Promise<boolean> {
      return appAllows(user, required) && (await holdsTeamRole(user, required));
    }

    export async function dashboard(user: User, id: string, access: DashboardAccess = "view"): Promise<boolean> {
      const row = await db().selectFrom("dashboards").select(["owner_id", "shared"]).where("id", "=", id).executeTakeFirst();
      if (!row || !appAllows(user, DASHBOARD_ACCESS_ROLE[access])) return false;
      if (user.isAdmin || row.owner_id === user.id) return true;
      if (access === "view" && row.shared) return true;
      const roles = await db()
        .selectFrom("dashboard_teams as dt")
        .innerJoin("team_members as tm", "tm.team_id", "dt.team_id")
        .select("tm.role")
        .where("dt.dashboard_id", "=", id)
        .where("tm.user_id", "=", user.id)
        .execute();
      return roles.some((r) => hasTeamRole(r.role, DASHBOARD_ACCESS_ROLE[access]));
    }
  }

  export async function grantable(user: User, connectionId: string, access: Access | null): Promise<void> {
    if (user.isAdmin || access === null) return;
    const ok = access === "write" ? await can.write(user, connectionId) : await can.read(user, connectionId);
    if (!ok) throw new AuthError(`You cannot grant ${access} access that you do not have yourself`, 403);
  }

  export async function connection(idOrName: string, access: Access = "read"): Promise<User> {
    const user = await permission();
    const conn = await getConnection(idOrName);
    if (!conn) throw new AuthError(`Unknown connection: ${idOrName}`, 404);
    const allowed = access === "write" ? await can.write(user, conn.id) : await can.read(user, conn.id);
    if (!allowed) throw new AuthError(`You do not have ${access} access to "${idOrName}"`, 403);
    return user;
  }

  export async function dashboard(id: string, access: DashboardAccess = "view"): Promise<User> {
    const user = await permission();
    if (!(await can.dashboard(user, id, access))) throw new AuthError(`You do not have ${access} access to this dashboard`, 403);
    return user;
  }

  export namespace dashboard {
    export async function checker(user: User): Promise<DashboardPermissionChecker> {
      if (user.isAdmin) return () => FULL_DASHBOARD_PERMISSIONS;
      const roles = await listTeamRolesForUser(user.id);
      const editable = new Set(roles.filter((t) => hasTeamRole(t.role, "editor")).map((t) => t.id));
      const managed = new Set(roles.filter((t) => hasTeamRole(t.role, "manager")).map((t) => t.id));
      const full = FULL_DASHBOARD_PERMISSIONS.filter((p) => appAllows(user, DASHBOARD_ACCESS_ROLE[p]));
      const edit = full.filter((p) => p === "edit");
      return ({ ownerId, teams }) => {
        if (ownerId === user.id || teams.some((id) => managed.has(id))) return full;
        return teams.some((id) => editable.has(id)) ? edit : [];
      };
    }

    export async function variables(user: User, access: Access, items: DashboardVariable[]): Promise<void> {
      if (access === "read" && !user.app) return;
      const names = [...new Set(items.flatMap(variableConnections))];
      if (names.length === 0) return;
      const readable = await readableConnectionIds(user);
      if (readable === "all") return;
      for (const name of names) {
        const conn = await getConnection(name);
        if (!conn || !readable.has(conn.id)) {
          throw new AuthError("This dashboard has variables on connections you can't read", 403);
        }
      }
    }
  }

  export async function manage(idOrName: string): Promise<User> {
    const user = await permission();
    const conn = await getConnection(idOrName);
    if (!conn) throw new AuthError(`Unknown connection: ${idOrName}`, 404);
    if (user.isAdmin) return user;
    const grant = await db()
      .selectFrom("team_connections as tc")
      .innerJoin("team_members as tm", "tm.team_id", "tc.team_id")
      .select("tc.team_id")
      .where("tm.user_id", "=", user.id)
      .where("tc.connection_id", "=", conn.id)
      .where("tm.role", "=", "manager")
      .limit(1)
      .executeTakeFirst();
    if (!grant) throw new AuthError(`"${idOrName}" can only be managed by an admin or a manager of a team with this connection`, 403);
    return user;
  }

  export async function metadata(idOrName: string): Promise<User> {
    const user = await permission();
    const conn = await getConnection(idOrName);
    if (!conn) throw new AuthError(`Unknown connection: ${idOrName}`, 404);
    if (user.isAdmin) return user;
    const grant = await db()
      .selectFrom("team_connections as tc")
      .innerJoin("team_members as tm", "tm.team_id", "tc.team_id")
      .select("tc.team_id")
      .where("tm.user_id", "=", user.id)
      .where("tc.connection_id", "=", conn.id)
      .where((eb) => eb.or([eb("tm.role", "=", "manager"), eb.and([eb("tc.access", "=", "write"), eb("tm.role", "=", "editor")])]))
      .limit(1)
      .executeTakeFirst();
    if (!grant) {
      throw new AuthError(`Editing "${idOrName}" requires the manager role on a team with this connection, or write access`, 403);
    }
    return user;
  }

  export async function managed(user: User): Promise<"all" | Set<string>> {
    if (user.isAdmin) return "all";
    const rows = await db()
      .selectFrom("team_connections as tc")
      .innerJoin("team_members as tm", "tm.team_id", "tc.team_id")
      .select("tc.connection_id")
      .distinct()
      .where("tm.user_id", "=", user.id)
      .where("tm.role", "=", "manager")
      .execute();
    return new Set(rows.map((r) => r.connection_id));
  }

  export async function connections(idsOrNames: string[]): Promise<User> {
    const user = await permission();
    for (const key of idsOrNames) {
      const conn = await getConnection(key);
      if (!conn) throw new AuthError(`Unknown connection: ${key}`, 404);
      if (!(await can.read(user, conn.id))) throw new AuthError(`You do not have read access to "${conn.name}"`, 403);
    }
    return user;
  }
}
