import type { TokenParams, ParamsProps } from "@/lib/types/route";
import { ok, fail } from "@/lib/api";
import { AuthError, requireUser } from "@/lib/auth/session";
import { cancelExportStream, getExportStreamProgress } from "@/lib/exports/streams";

type Params = ParamsProps<TokenParams>;

export async function GET(_req: Request, { params }: Params) {
  try {
    const { token } = await params;
    const user = await requireUser();
    const progress = await getExportStreamProgress(token, user.id);
    if (!progress) throw new AuthError("Export link expired", 404);
    return ok(progress);
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  try {
    const { token } = await params;
    const user = await requireUser();
    if (!(await cancelExportStream(token, user.id))) throw new AuthError("Not found", 404);
    return ok({ cancelled: true });
  } catch (e) {
    return fail(e);
  }
}
