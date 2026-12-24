import { z } from "zod";
import { createSearchParams, handler } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { searchTeams } from "@/lib/auth/store";
import { pageLimit } from "@/config";

const getQuery = createSearchParams({ q: z.string().default(""), limit: z.coerce.number().optional() });

export const GET = handler(getQuery, async function GET(_req, { q, limit }) {
  const user = await permission.anyTeam("manager");
  const found = await searchTeams(q, { limit: pageLimit(limit), managerUserId: user.isAdmin ? undefined : user.id });
  return found.map((t) => ({ id: t.id, name: t.name, label: t.label }));
});
