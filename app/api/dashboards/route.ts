import { z } from "zod";
import { ok } from "@/lib/api";
import { createBody, createSearchParams, handler } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { utcToIso } from "@/lib/timezone";
import { listDashboardsFor, type DashboardListQuery } from "@/lib/metadata/dashboard";
import { newDashboardSchema } from "@/lib/schemas/dashboard";
import { DASHBOARD_SORTS, DEFAULT_DASHBOARD_SORT } from "@/lib/types";
import { DEFAULT_PAGE_SIZE, PAGE_MAX_SIZE, TAG_FILTER_MAX_TAGS } from "@/config";
import { createDashboard } from "./save";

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

export const GET = handler(getQuery, async function GET(_req, query) {
  const user = await permission();
  const listQuery: DashboardListQuery = {
    q: query.q,
    tags: query.tags ?? [],
    ownerId: query.owner,
    audience: query.audience,
    connections: query.connection ? [query.connection] : [],
    limit: query.limit,
    offset: query.offset,
    pinnedOnly: query.pinned,
    sort: query.sort,
  };
  const { rows, total } = await listDashboardsFor(user, listQuery);
  const dated = rows.map((d) => ({ ...d, createdAt: utcToIso(d.createdAt) }));
  return ok(dated, { headers: { "X-Total-Count": String(total) } });
});

const getBody = createBody(newDashboardSchema);

export const POST = handler(getBody, async function POST(_req, body) {
  const user = await permission.anyTeam("editor");
  return ok(await createDashboard(user, body), { status: 201 });
});
