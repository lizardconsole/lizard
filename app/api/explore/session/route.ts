import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { getCatalog } from "@/lib/introspect/catalog";
import { permission } from "@/lib/auth/permission";
import { createSearchSession } from "@/lib/data/global-search";

const bodySchema = z.object({ connection: z.string().min(1) });

export async function POST(req: Request) {
  try {
    await permission();
    const { connection } = bodySchema.parse(await req.json());
    await permission.connections([connection]);
    const catalog = await getCatalog({ scope: [connection], signal: req.signal });
    return ok(await createSearchSession(catalog.connections));
  } catch (e) {
    return fail(e);
  }
}
