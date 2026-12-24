import { z } from "zod";
import { createSearchParams, handler } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { listConnectionTeams } from "@/lib/auth/store";
import { PAGE_MAX_SIZE } from "@/config";

const getQuery = createSearchParams({
  ids: z.array(z.string().min(1)).max(PAGE_MAX_SIZE).default([]),
});

export const GET = handler(getQuery, async function GET(_req, { ids }) {
  const user = await permission();
  return await listConnectionTeams(user, ids);
});
