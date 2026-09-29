import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { createSearchParams } from "@/lib/handler";
import { requireUser } from "@/lib/auth/session";
import { searchTags, TAG_SUGGESTION_LIMIT } from "@/lib/metadata/store";

const getQuery = createSearchParams({
  q: z.string().default(""),
  limit: z.coerce.number().int().min(1).max(TAG_SUGGESTION_LIMIT).catch(TAG_SUGGESTION_LIMIT),
});

export async function GET(req: Request) {
  try {
    await requireUser();
    const { q, limit } = getQuery(req);
    return ok(await searchTags(q, limit));
  } catch (e) {
    return fail(e);
  }
}
