import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { requireUser, requireAdmin } from "@/lib/auth/session";
import {
  listTeamsPage,
  listTeamsForUser,
  listTeamMembersFor,
  listTeamGrantsFor,
  createTeam,
  type ListTeamsPageOptions,
} from "@/lib/auth/store";
import { logAudit, getConnection } from "@/lib/metadata/store";

const createSchema = z.object({
  name: z.string().min(1),
  tags: z.array(z.string()).optional(),
  managerIds: z.array(z.string()).optional(),
});

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const mine = url.searchParams.get("mine");
    if (mine) {
      const user = await requireUser();
      const teams = listTeamsForUser(user.id);
      const membersByTeam = listTeamMembersFor(teams.map((t) => t.id));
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
    // Enriched (members+grants) listing: an admin sees every team; anyone
    // else sees only the team(s) they manage — a plain member has nothing
    // to configure here, and the Teams tab is reachable by anyone now that
    // management can be delegated.
    const user = await requireUser();
    const q = url.searchParams.get("q") ?? "";
    const tags = url.searchParams.getAll("tags");
    // Accepts either the connection's id or its name (getConnection resolves
    // both) — the client sends the name it already has from the picker.
    const connectionParam = url.searchParams.get("connection");
    const connectionId = connectionParam ? (getConnection(connectionParam)?.id ?? "__none__") : undefined;
    const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Number(url.searchParams.get("pageSize")) || DEFAULT_PAGE_SIZE));
    const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
    const pageOptions: ListTeamsPageOptions = {
      q,
      managerUserId: user.role === "admin" ? undefined : user.id,
      tags,
      connectionId,
      limit: pageSize,
      offset: (page - 1) * pageSize,
    };
    const { rows: all, total } = listTeamsPage(pageOptions);
    const ids = all.map((t) => t.id);
    const membersByTeam = listTeamMembersFor(ids);
    const grantsByTeam = listTeamGrantsFor(ids);
    const teams = all.map((t) => ({
      ...t,
      members: membersByTeam.get(t.id) ?? [],
      grants: grantsByTeam.get(t.id) ?? [],
    }));
    return ok(teams, { headers: { "X-Total-Count": String(total) } });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireAdmin();
    const body = createSchema.parse(await req.json());
    const team = createTeam(body, user.id, body.managerIds);
    logAudit({ actor: user.id, action: "team_created" });
    return ok(team, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
