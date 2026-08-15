import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { requireUser, requireAdmin } from "@/lib/auth/session";
import {
  listTeams,
  listTeamsForUser,
  listManagedTeams,
  listTeamMembersFor,
  listTeamGrantsFor,
  createTeam,
} from "@/lib/auth/store";
import { logAudit } from "@/lib/metadata/store";

const createSchema = z.object({
  name: z.string().min(1),
  tags: z.array(z.string()).optional(),
  managerIds: z.array(z.string()).optional(),
});

export async function GET(req: Request) {
  try {
    const mine = new URL(req.url).searchParams.get("mine");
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
            myRole: members.find((m) => m.id === user.id)?.teamRole ?? "member",
          };
        }),
      );
    }
    // Enriched (members+grants) listing: an admin sees every team; anyone
    // else sees only the team(s) they manage — a plain member has nothing
    // to configure here, and the Teams tab is reachable by anyone now that
    // management can be delegated.
    const user = await requireUser();
    const all = user.role === "admin" ? listTeams() : listManagedTeams(user.id);
    const ids = all.map((t) => t.id);
    const membersByTeam = listTeamMembersFor(ids);
    const grantsByTeam = listTeamGrantsFor(ids);
    const teams = all.map((t) => ({
      ...t,
      members: membersByTeam.get(t.id) ?? [],
      grants: grantsByTeam.get(t.id) ?? [],
    }));
    return ok(teams);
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
    if (e instanceof z.ZodError) {
      return fail(new Error(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")));
    }
    return fail(e);
  }
}
