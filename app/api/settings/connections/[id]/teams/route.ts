import type { IdParams, ParamsProps } from "@/lib/types/route";
import { ok, fail } from "@/lib/api";
import { listTeamsForConnection } from "@/lib/auth/store";
import { requireConnectionAccess } from "@/lib/auth/session";

type Params = ParamsProps<IdParams>;

export async function GET(_req: Request, { params }: Params) {
  try {
    const { id } = await params;
    await requireConnectionAccess(id, "read");
    return ok(await listTeamsForConnection(id));
  } catch (e) {
    return fail(e);
  }
}
