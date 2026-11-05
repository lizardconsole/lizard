import type { ConnectionParams, ParamsProps } from "@/lib/types/route";
import { ok, fail } from "@/lib/api";
import { loadSchemaDetail } from "@/lib/introspect/schema-detail";
import { permission } from "@/lib/auth/permission";

export async function GET(req: Request, { params }: ParamsProps<ConnectionParams>) {
  try {
    const user = await permission();
    const { connection } = await params;
    return ok(await loadSchemaDetail(user, connection, new URL(req.url).searchParams.get("schema")));
  } catch (e) {
    return fail(e);
  }
}
