import { z } from "zod";
import { abort, createBody, createParams, handler } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { listTeamGrants, setTeamGrant, getTeamById } from "@/lib/auth/store";
import { getConnection } from "@/lib/metadata/store";
import { logAudit } from "@/lib/metadata/audit";

const getRouteParams = createParams({ id: z.string() });

export const GET = handler(getRouteParams, async function GET(_req, { id }) {
  await permission.teamById(id, "manager");
  return await listTeamGrants(id);
});

const getBody = createBody(
  z.object({
    connectionId: z.string(),
    access: z.enum(["read", "write"]).nullable(),
  }),
);

export const POST = handler(getBody, getRouteParams, async function POST(_req, body, { id }) {
  const user = await permission.teamById(id, "manager");
  const team = await getTeamById(id);
  abort.assert(team, "Team not found");
  await permission.grantable(user, body.connectionId, body.access);
  await setTeamGrant(id, body.connectionId, body.access);
  const connName = (await getConnection(body.connectionId))?.name ?? body.connectionId;
  logAudit({
    actor: user.id,
    action: "team_grant_changed",
    sql: `${team.name}: ${connName} → ${body.access ?? "revoked"}`,
  });
  return await listTeamGrants(id);
});
