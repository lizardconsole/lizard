import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { createSearchParams } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import {
  listTeamsPage,
  listTeamsForUser,
  listTeamMembersFor,
  createTeam,
  getUsersByIds,
  type ListTeamsPageOptions,
} from "@/lib/auth/store";
import { CrudError } from "@/lib/errors";
import { getConnection } from "@/lib/metadata/store";
import { logAudit } from "@/lib/metadata/audit";
import { membershipManagedBySSO } from "@/lib/auth/auth-mode";

const createSchema = z.object({
  name: z.string().trim().min(1),
  label: z.string().trim().optional(),
  tags: z.array(z.string()).optional(),
  managerIds: z.array(z.string()).optional(),
});

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

const getQuery = createSearchParams({
  mine: z.string().optional(),
  q: z.string().default(""),
  tags: z.array(z.string()).optional(),
  connection: z.string().optional(),
  member: z.string().optional(),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
  page: z.coerce.number().int().min(1).default(1),
});

export async function GET(req: Request) {
  try {
    const query = getQuery(req);
    if (query.mine) {
      const user = await permission();
      const teams = await listTeamsForUser(user.id);
      const membersByTeam = await listTeamMembersFor(teams.map((t) => t.id));
      return ok(
        teams.map((t) => {
          const members = membersByTeam.get(t.id) ?? [];
          return {
            ...t,
            managers: members.filter((m) => m.teamRole === "manager"),
            myRole: members.find((m) => m.id === user.id)?.teamRole ?? "reader",
          };
        }),
      );
    }
    const user = await permission();
    const connectionId = query.connection ? ((await getConnection(query.connection))?.id ?? "__none__") : undefined;
    const pageOptions: ListTeamsPageOptions = {
      q: query.q,
      managerUserId: user.isAdmin ? undefined : user.id,
      memberUserId: user.isAdmin ? (query.member ?? undefined) : undefined,
      tags: query.tags ?? [],
      connectionId,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    };
    const { rows: teams, total } = await listTeamsPage(pageOptions);
    return ok(teams, { headers: { "X-Total-Count": String(total) } });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  try {
    const user = await permission.admin();
    const body = createSchema.parse(await req.json());
    const requested = body.managerIds ?? [];
    const ssoManaged = (await getUsersByIds(requested)).filter(membershipManagedBySSO);
    if (ssoManaged.length > 0) {
      const who = ssoManaged.map((u) => u.email).join(", ");
      throw new CrudError(`${who} get their teams from your identity provider — assign them a "${body.name}:manager" role there`, 400);
    }
    const managerIds = requested.length > 0 ? requested : membershipManagedBySSO(user) ? [] : [user.id];
    const team = await createTeam({ name: body.name, label: body.label, tags: body.tags ?? [] }, user.id, managerIds);
    logAudit({ actor: user.id, action: "team_created" });
    return ok(team, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
