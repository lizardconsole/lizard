import { ok } from "@/lib/api";
import { createSearchParams, handler } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { listConnectionOptions, toConnectionOption } from "@/lib/metadata/connection";
import { pageLimit } from "@/config";
import { z } from "zod";
import { DB_ENGINES, type DBEngine } from "@/lib/types";

const getQuery = createSearchParams({
  q: z.string().optional(),
  tags: z.array(z.string()).default([]),
  limit: z.coerce.number().optional().catch(undefined),
  engine: z.enum(DB_ENGINES as [DBEngine, ...DBEngine[]]).optional(),
  team: z.string().optional(),
});

export const GET = handler(getQuery, async function GET(_req, query) {
  const user = await permission();
  const { rows, total } = await listConnectionOptions({
    user,
    q: query.q,
    tags: query.tags.filter(Boolean),
    limit: pageLimit(query.limit),
    engine: query.engine,
    teamId: query.team,
  });
  const page = rows.map((c) => toConnectionOption(c, c.actorCanWrite));
  return ok(page, { headers: { "X-Total-Count": String(total) } });
});
