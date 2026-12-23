import { z } from "zod";
import { ok } from "@/lib/api";
import { permission } from "@/lib/auth/permission";
import { abort, createBody, createParams, createSearchParams, handler } from "@/lib/handler";
import { DEFAULT_PAGE_SIZE, PAGE_MAX_SIZE } from "@/config";
import {
  listTeamMembersPage,
  getTeamMember,
  addTeamMember,
  removeTeamMember,
  setTeamMemberRole,
  getUserById,
  getTeamById,
} from "@/lib/auth/store";
import { logAudit } from "@/lib/metadata/audit";
import { assertMembershipEditable } from "@/lib/auth/auth-mode";

const ROLES = ["reader", "editor", "manager"] as const;

const getRouteParams = createParams({ id: z.string() });

const getQuery = createSearchParams({
  q: z.string().default(""),
  role: z.enum(ROLES).optional(),
  pageSize: z.coerce.number().int().min(1).max(PAGE_MAX_SIZE).default(DEFAULT_PAGE_SIZE),
  page: z.coerce.number().int().min(1).default(1),
});

export const GET = handler(getQuery, getRouteParams, async function GET(_req, query, { id }) {
  await permission.teamById(id, "manager");
  const { rows, total } = await listTeamMembersPage({
    teamId: id,
    q: query.q,
    role: query.role,
    limit: query.pageSize,
    offset: (query.page - 1) * query.pageSize,
  });
  return ok(rows, { headers: { "X-Total-Count": String(total) } });
});

const getPostBody = createBody(z.object({ userId: z.string(), role: z.enum(ROLES).default("reader") }));

export const POST = handler(getPostBody, getRouteParams, async function POST(_req, body, { id }) {
  const user = await permission.teamById(id, "manager");
  const team = await getTeamById(id);
  abort.assert(team, "Team not found");
  const target = await getUserById(body.userId);
  abort.assert(target, "User not found");
  assertMembershipEditable(target);
  await addTeamMember(id, body.userId, body.role);
  logAudit({ actor: user.id, action: "team_member_added", sql: `${target.email} → ${team.name}` });
  return ok(await getTeamMember(id, body.userId), { status: 201 });
});

const getPatchBody = createBody(z.object({ userId: z.string(), role: z.enum(ROLES) }));

export const PATCH = handler(getPatchBody, getRouteParams, async function PATCH(_req, body, { id }) {
  const user = await permission.teamById(id, "manager");
  assertMembershipEditable(await getUserById(body.userId));
  await setTeamMemberRole(id, body.userId, body.role);
  logAudit({ actor: user.id, action: "team_member_role_changed", sql: `${body.userId} → ${body.role}` });
  return await getTeamMember(id, body.userId);
});

const getDeleteQuery = createSearchParams({ userId: z.string().min(1) });

export const DELETE = handler(getDeleteQuery, getRouteParams, async function DELETE(_req, { userId }, { id }) {
  const user = await permission.teamById(id, "manager");
  const team = await getTeamById(id);
  const target = await getUserById(userId);
  assertMembershipEditable(target);
  await removeTeamMember(id, userId);
  logAudit({
    actor: user.id,
    action: "team_member_removed",
    sql: `${target?.email ?? userId} ← ${team?.name ?? id}`,
  });
  return { removed: true };
});
