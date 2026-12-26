import { z } from "zod";
import { abort, createBody, createParams, handler } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { updateTeam, deleteTeam, getTeamById } from "@/lib/auth/store";
import { logAudit } from "@/lib/metadata/audit";

const getRouteParams = createParams({ id: z.string() });

export const GET = handler(getRouteParams, async function GET(_req, { id }) {
  await permission.teamById(id, "manager");
  const team = await getTeamById(id);
  abort.assert(team, "Team not found");
  return team;
});

const getBody = createBody(
  z.object({
    name: z.string().trim().min(1).optional(),
    label: z.string().trim().min(1).optional(),
    tags: z.array(z.string()).optional(),
  }),
);

export const PATCH = handler(getBody, getRouteParams, async function PATCH(_req, body, { id }) {
  await permission.admin();
  abort.assert(await getTeamById(id), "Team not found");
  return await updateTeam(id, { name: body.name, label: body.label, tags: body.tags });
});

export const DELETE = handler(getRouteParams, async function DELETE(_req, { id }) {
  const user = await permission.admin();
  const team = await getTeamById(id);
  await deleteTeam(id);
  logAudit({ actor: user.id, action: "team_deleted", sql: team?.label ?? id });
  return { deleted: true };
});
