import { ok, fail } from "@/lib/api";
import { listTeamsForConnection } from "@/lib/auth/store";
import { requireConnectionAccess } from "@/lib/auth/session";

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Params) {
  try {
    const { id } = await params;
    await requireConnectionAccess(id, "read");
    return ok(listTeamsForConnection(id));
  } catch (e) {
    return fail(e);
  }
}
