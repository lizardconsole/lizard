import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { getUserPref, setUserPref } from "@/lib/metadata/store";
import { requireUser } from "@/lib/auth/session";

// Generic per-user preference store for settings that aren't scoped to a
// connection or a table/column — see app/api/conn-prefs/route.ts and
// app/api/table-prefs/route.ts for those. GET returns one key's value (or
// null); POST upserts it.

const querySchema = z.object({ key: z.string().min(1) });

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const url = new URL(req.url);
    const { key } = querySchema.parse({ key: url.searchParams.get("key") });
    return ok(getUserPref(user.id, key));
  } catch (e) {
    return fail(e);
  }
}

const bodySchema = z.object({
  key: z.string().min(1),
  value: z.unknown(),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = bodySchema.parse(await req.json());
    setUserPref(user.id, body.key, body.value);
    return ok({ saved: true });
  } catch (e) {
    return fail(e);
  }
}
