import type { IdParams, ParamsProps } from "@/lib/types/route";
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { assertGrantable } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";
import { listTeamGrants, setTeamGrant, getTeamById } from "@/lib/auth/store";
import { getConnection, logAudit } from "@/lib/metadata/store";

type Params = ParamsProps<IdParams>;

const schema = z.object({
  connectionId: z.string(),
  access: z.enum(["read", "write"]).nullable(),
});

export async function GET(_req: Request, { params }: Params) {
  try {
    const { id } = await params;
    await permission.teamById(id, "manager");
    return ok(await listTeamGrants(id));
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request, { params }: Params) {
  try {
    const { id } = await params;
    const user = await permission.teamById(id, "manager");
    const team = await getTeamById(id);
    if (!team) return fail(new Error("Team not found"));
    const body = schema.parse(await req.json());
    await assertGrantable(user, body.connectionId, body.access);
    await setTeamGrant(id, body.connectionId, body.access);
    const connName = (await getConnection(body.connectionId))?.name ?? body.connectionId;
    logAudit({
      actor: user.id,
      action: "team_grant_changed",
      sql: `${team.name}: ${connName} → ${body.access ?? "revoked"}`,
    });
    return ok(await listTeamGrants(id));
  } catch (e) {
    return fail(e);
  }
}
