import type { ConnectionParams, ParamsProps } from "@/lib/types/route";
import { ok, fail } from "@/lib/api";
import { loadSchemaDetail } from "@/lib/introspect/schema-detail";
import { requireUser } from "@/lib/auth/session";

export async function GET(req: Request, { params }: ParamsProps<ConnectionParams>) {
  try {
    const user = await requireUser();
    const { connection } = await params;
    return ok(await loadSchemaDetail(user, connection, new URL(req.url).searchParams.get("schema")));
  } catch (e) {
    return fail(e);
  }
}
