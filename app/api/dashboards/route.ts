import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { createSearchParams } from "@/lib/handler";
import { addDashboard } from "@/lib/metadata/store";
import { requireUser, requireAnyTeamEditor, assertOwnTeams } from "@/lib/auth/session";
import { listDashboardsFor, type DashboardListQuery } from "@/lib/metadata/dashboard-list";
import { datetimeRangeSchema } from "@/lib/schemas/dashboard";
import { DEFAULT_PAGE_SIZE, PAGE_MAX_SIZE, TAG_FILTER_MAX } from "@/config";

const getQuery = createSearchParams({
  q: z.string().default(""),
  tags: z.array(z.string().min(1)).max(TAG_FILTER_MAX).optional(),
  pinned: z
    .enum(["0", "1"])
    .optional()
    .transform((v) => v === "1"),
  limit: z.coerce.number().int().min(1).max(PAGE_MAX_SIZE).default(DEFAULT_PAGE_SIZE),
  offset: z.coerce.number().int().min(0).default(0),
});

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const query = getQuery(req);

    const listQuery: DashboardListQuery = {
      q: query.q,
      tags: query.tags ?? [],
      limit: query.limit,
      offset: query.offset,
      pinnedOnly: query.pinned,
    };
    const { rows, total } = await listDashboardsFor(user, listQuery);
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
    const dashboard = await addDashboard({
      name: body.name,
      ownerId: user.id,
      refreshSeconds: body.refreshSeconds ?? null,
      shared: body.shared ?? true,
      tags: body.tags ?? [],
      teamIds: body.teamIds ?? [],
      options: {
        layout: body.layout ?? "grid",
        showDatetime: body.showDatetime ?? false,
        ...(body.datetimeDefault !== undefined && { datetimeDefault: body.datetimeDefault }),
      },
    });
    return ok(dashboard, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
