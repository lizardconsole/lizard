import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { requireTeamManager, assertGrantable } from "@/lib/auth/session";
import { listTeamGrants, setTeamGrant, getTeamById } from "@/lib/auth/store";
import { getConnection, logAudit } from "@/lib/metadata/store";

type Params = { params: Promise<{ id: string }> };

const schema = z.object({
  connectionId: z.string(),
  access: z.enum(["read", "write"]).nullable(), // null revokes
});

export async function GET(_req: Request, { params }: Params) {
  try {
    const { id } = await params;
    await requireTeamManager(id);
    return ok(listTeamGrants(id));
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request, { params }: Params) {
  try {
    const { id } = await params;
    const user = await requireTeamManager(id);
    const team = getTeamById(id);
    if (!team) return fail(new Error("Team not found"));
    const body = schema.parse(await req.json());
    // Managing this team says nothing about which connection may be granted —
    // that has to be checked against the actor's own access.
    assertGrantable(user, body.connectionId, body.access);
    setTeamGrant(id, body.connectionId, body.access);
    const connName = getConnection(body.connectionId)?.name ?? body.connectionId;
    logAudit({
      actor: user.id,
      action: "team_grant_changed",
      sql: `${team.name}: ${connName} → ${body.access ?? "revoked"}`,
    });
    return ok(listTeamGrants(id));
  } catch (e) {
    if (e instanceof z.ZodError) {
      return fail(new Error(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")));
    }
    return fail(e);
  }
}
