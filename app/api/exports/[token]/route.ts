import type { TokenParams, ParamsProps } from "@/lib/types/route";
import { ok, fail } from "@/lib/api";
import { AuthError } from "@/lib/auth/session";
import { abort } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { cancelExportStream, getExportStreamProgress } from "@/lib/exports/streams";

type Params = ParamsProps<TokenParams>;

export async function GET(_req: Request, { params }: Params) {
  try {
    const { token } = await params;
    const user = await permission();
    const progress = await getExportStreamProgress(token, user.id);
    abort.assert(progress, "Export link expired");
    return ok(progress);
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  try {
    const { token } = await params;
    const user = await permission();
    if (!(await cancelExportStream(token, user.id))) throw new AuthError("Not found", 404);
    return ok({ cancelled: true });
  } catch (e) {
    return fail(e);
  }
}
