import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { addDashboard } from "@/lib/metadata/store";
import { requireUser, requireAnyTeamEditor, assertOwnTeams } from "@/lib/auth/session";
import { listDashboardsFor } from "@/lib/metadata/dashboard-list";
import { datetimeRangeSchema } from "@/lib/schemas/dashboard";
import { DEFAULT_DASHBOARD_LIST_LIMIT, MAX_DASHBOARD_LIST_LIMIT } from "@/config";

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const url = new URL(req.url);
    const q = url.searchParams.get("q") ?? undefined;
    const pinnedOnly = url.searchParams.get("pinned") === "1";
    const limit = Math.min(
      MAX_DASHBOARD_LIST_LIMIT,
      Math.max(1, Number(url.searchParams.get("limit")) || DEFAULT_DASHBOARD_LIST_LIMIT),
    );

    const { rows, total } = listDashboardsFor(user, { q, limit, pinnedOnly });
    return ok(rows, { headers: { "X-Total-Count": String(total) } });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireAnyTeamEditor();
    const body = z
      .object({
        name: z.string().min(1),
        refreshSeconds: z.number().nullable().optional(),
        shared: z.boolean().optional(),
        tags: z.array(z.string()).optional(),
        teamIds: z.array(z.string()).optional(),
        layout: z.enum(["grid", "solo"]).optional(),
        showDatetime: z.boolean().optional(),
        datetimeDefault: datetimeRangeSchema.optional(),
      })
      .parse(await req.json());
    await assertOwnTeams(user, body.teamIds ?? []);
    const dashboard = addDashboard({
      name: body.name,
      ownerId: user.id,
      refreshSeconds: body.refreshSeconds ?? null,
      shared: body.shared,
      tags: body.tags,
      teamIds: body.teamIds,
      options: {
        layout: body.layout ?? "grid",
        showDatetime: body.showDatetime ?? false,
        datetimeDefault: body.datetimeDefault,
      },
    });
    return ok(dashboard, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
