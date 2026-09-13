import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { getUserColumnPrefs, setUserColumnPrefs } from "@/lib/metadata/store";
import { requireUser } from "@/lib/auth/session";

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const url = new URL(req.url);
    const connectionId = url.searchParams.get("connectionId") ?? "";
    const schema = url.searchParams.get("schema") ?? "";
    const table = url.searchParams.get("table") ?? "";
    if (!connectionId || !schema || !table) {
      return fail(new Error("connectionId, schema and table are required"));
    }
    return ok(getUserColumnPrefs(user.id, connectionId, schema, table));
  } catch (e) {
    return fail(e);
  }
}

const bodySchema = z.object({
  connectionId: z.string().min(1),
  schema: z.string().min(1),
  table: z.string().min(1),
  columns: z.array(z.object({ column: z.string().min(1), hidden: z.boolean() })).min(1),
});

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = bodySchema.parse(await req.json());
    setUserColumnPrefs(user.id, body.connectionId, body.schema, body.table, body.columns);
    return ok({ saved: true });
  } catch (e) {
    return fail(e);
  }
}
