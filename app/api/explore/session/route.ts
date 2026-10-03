import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { getCatalog } from "@/lib/introspect/catalog";
import { requireUser, requireAllReadable } from "@/lib/auth/session";
import { createSearchSession } from "@/lib/data/global-search";

const bodySchema = z.object({ connection: z.string().min(1) });

export async function POST(req: Request) {
  try {
    await requireUser();
    const { connection } = bodySchema.parse(await req.json());
    await requireAllReadable([connection]);
    const catalog = await getCatalog({ scope: [connection], signal: req.signal });
    return ok(await createSearchSession(catalog.connections));
  } catch (e) {
    return fail(e);
  }
}
