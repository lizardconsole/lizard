import type { ConnectionParams, ParamsProps } from "@/lib/types/route";
import { ok, fail } from "@/lib/api";
import { permission } from "@/lib/auth/permission";
import { loadConnectionOption } from "@/lib/auth/connection-option";
import { CrudError } from "@/lib/errors";

export async function GET(_req: Request, { params }: ParamsProps<ConnectionParams>) {
  try {
    const user = await permission();
    const { connection } = await params;
    const option = await loadConnectionOption(user, decodeURIComponent(connection));
    if (!option) return fail(new CrudError("Connection not found", 404));
    return ok(option);
  } catch (e) {
    return fail(e);
  }
}
