import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { getUserConnPref, setUserConnPref } from "@/lib/metadata/store";
import { requireUser, requireAllReadable } from "@/lib/auth/session";

// The connection-scoped sibling of app/api/prefs/route.ts — a generic
// per-user, per-connection preference store for settings that aren't scoped
// to a specific table/column (see app/api/table-prefs/route.ts for those).
// GET returns one key's value (or null); POST upserts it.

const querySchema = z.object({
  connectionId: z.string().min(1),
  key: z.string().min(1),
});

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const url = new URL(req.url);
    const { connectionId, key } = querySchema.parse({
      connectionId: url.searchParams.get("connectionId"),
      key: url.searchParams.get("key"),
    });
    await requireAllReadable([connectionId]);
    return ok(getUserConnPref(user.id, connectionId, key));
  } catch (e) {
    return fail(e);
  }
}

const bodySchema = z.object({
  connectionId: z.string().min(1),
  key: z.string().min(1),
  value: z.unknown(),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = bodySchema.parse(await req.json());
    await requireAllReadable([body.connectionId]);
    setUserConnPref(user.id, body.connectionId, body.key, body.value);
    return ok({ saved: true });
  } catch (e) {
    return fail(e);
  }
}
