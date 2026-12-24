import { z } from "zod";
import { createSearchParams, handler } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { searchGrantingTeams } from "@/lib/auth/store";
import { DEFAULT_PAGE_SIZE } from "@/config";

const getQuery = createSearchParams({
  q: z.string().default(""),
  id: z.string().optional(),
});

export const GET = handler(getQuery, async function GET(_req, { q, id }) {
  const user = await permission();
  return await searchGrantingTeams(user, { q, id, limit: DEFAULT_PAGE_SIZE });
});
