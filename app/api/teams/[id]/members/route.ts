import type { IdParams, ParamsProps } from "@/lib/types/route";
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { permission } from "@/lib/auth/permission";
import { createSearchParams } from "@/lib/handler";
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

type Params = ParamsProps<IdParams>;

const ROLES = ["reader", "editor", "manager"] as const;

const postSchema = z.object({ userId: z.string(), role: z.enum(ROLES).default("reader") });
const patchSchema = z.object({ userId: z.string(), role: z.enum(ROLES) });

const getQuery = createSearchParams({
  q: z.string().default(""),
  role: z.enum(ROLES).optional(),
  pageSize: z.coerce.number().int().min(1).max(PAGE_MAX_SIZE).default(DEFAULT_PAGE_SIZE),
  page: z.coerce.number().int().min(1).default(1),
});

export async function GET(req: Request, { params }: Params) {
  try {
    const { id } = await params;
    await permission.teamById(id, "manager");
    const query = getQuery(req);
    const { rows, total } = await listTeamMembersPage({
      teamId: id,
      q: query.q,
      role: query.role,
      limit: query.pageSize,
      offset: (query.page - 1) * query.pageSize,
    });
    return ok(rows, { headers: { "X-Total-Count": String(total) } });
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
    const body = postSchema.parse(await req.json());
    const target = await getUserById(body.userId);
    if (!target) return fail(new Error("User not found"));
    assertMembershipEditable(target);
    await addTeamMember(id, body.userId, body.role);
    logAudit({ actor: user.id, action: "team_member_added", sql: `${target.email} → ${team.name}` });
    return ok(await getTeamMember(id, body.userId), { status: 201 });
  } catch (e) {
    return fail(e);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  try {
    const { id } = await params;
    const user = await permission.teamById(id, "manager");
    const body = patchSchema.parse(await req.json());
    assertMembershipEditable(await getUserById(body.userId));
    await setTeamMemberRole(id, body.userId, body.role);
    logAudit({ actor: user.id, action: "team_member_role_changed", sql: `${body.userId} → ${body.role}` });
    return ok(await getTeamMember(id, body.userId));
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(req: Request, { params }: Params) {
  try {
    const { id } = await params;
    const user = await permission.teamById(id, "manager");
    const userId = new URL(req.url).searchParams.get("userId");
    if (!userId) return fail(new Error("userId is required"));
    const team = await getTeamById(id);
    const target = await getUserById(userId);
    assertMembershipEditable(target);
    await removeTeamMember(id, userId);
    logAudit({
      actor: user.id,
      action: "team_member_removed",
      sql: `${target?.email ?? userId} ← ${team?.name ?? id}`,
    });
    return ok({ removed: true });
  } catch (e) {
    return fail(e);
  }
}
