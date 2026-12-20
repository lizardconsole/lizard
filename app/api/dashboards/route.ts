import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { createSearchParams } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { resolveDashboardAudience } from "@/lib/auth/session";
import { utcToIso } from "@/lib/timezone";
import { logAudit } from "@/lib/metadata/audit";
import { addDashboard, listDashboardsFor, type DashboardListQuery } from "@/lib/metadata/dashboard";
import { datetimeRangeSchema } from "@/lib/schemas/dashboard";
import { DASHBOARD_SORTS, DEFAULT_DASHBOARD_SORT } from "@/lib/types";
import { DEFAULT_PAGE_SIZE, PAGE_MAX_SIZE, TAG_FILTER_MAX_TAGS } from "@/config";

const getQuery = createSearchParams({
  q: z.string().default(""),
  tags: z.array(z.string().min(1)).max(TAG_FILTER_MAX_TAGS).optional(),
  owner: z.string().min(1).optional(),
  audience: z.string().min(1).optional(),
  connection: z.string().min(1).optional(),
  sort: z.enum(DASHBOARD_SORTS).default(DEFAULT_DASHBOARD_SORT),
  pinned: z
    .enum(["0", "1"])
    .optional()
    .transform((v) => v === "1"),
  limit: z.coerce.number().int().min(1).max(PAGE_MAX_SIZE).default(DEFAULT_PAGE_SIZE),
  offset: z.coerce.number().int().min(0).default(0),
});

export async function GET(req: Request) {
  try {
    const user = await permission();
    const query = getQuery(req);

    const listQuery: DashboardListQuery = {
      q: query.q,
      tags: query.tags ?? [],
      ownerId: query.owner,
      audience: query.audience,
      connectionId: query.connection,
      limit: query.limit,
      offset: query.offset,
      pinnedOnly: query.pinned,
      sort: query.sort,
    };
    const { rows, total } = await listDashboardsFor(user, listQuery);
    const dated = rows.map((d) => ({ ...d, createdAt: utcToIso(d.createdAt) }));
    return ok(dated, { headers: { "X-Total-Count": String(total) } });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  try {
    const user = await permission.anyTeam("editor");
    const body = z
      .object({
        name: z.string().min(1),
        refreshSeconds: z.number().nullable().optional(),
        shared: z.boolean().optional(),
        teams: z.array(z.string()).optional(),
        tags: z.array(z.string()).optional(),
        showDatetime: z.boolean().optional(),
        datetimeDefault: datetimeRangeSchema.optional(),
      })
      .parse(await req.json());
    const dashboard = await addDashboard({
      name: body.name,
      ownerId: user.id,
      refreshSeconds: body.refreshSeconds ?? null,
      ...(await resolveDashboardAudience(user, body)),
      tags: body.tags ?? [],
      options: {
        showDatetime: body.showDatetime ?? false,
        ...(body.datetimeDefault !== undefined && { datetimeDefault: body.datetimeDefault }),
      },
    });
    logAudit({ actor: user.id, action: "dashboard_created", sql: dashboard.name });
    return ok(dashboard, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
