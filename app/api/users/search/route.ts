import { z } from "zod";
import { abort, createSearchParams, handler } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { searchUsers, listManagedTeams } from "@/lib/auth/store";
import { pageLimit } from "@/config";

const getQuery = createSearchParams({ q: z.string().default(""), limit: z.coerce.number().optional() });

export const GET = handler(getQuery, async function GET(_req, { q, limit }) {
  const user = await permission("session");
  if (!user.isAdmin && (await listManagedTeams(user.id)).length === 0) abort.forbidden("You do not manage any team");
  const found = await searchUsers(q, pageLimit(limit));
  return found.map((u) => ({ id: u.id, email: u.email, name: u.name }));
});
