import type { ConnectionTableParams, ParamsProps } from "@/lib/types/route";
import { ok, fail } from "@/lib/api";
import { restoreRowRevision } from "@/app/api/data/crud";
import { getConnection } from "@/lib/metadata/store";
import { history } from "@/lib/metadata/history";
import { requireConnectionAccess } from "@/lib/auth/session";
import { CrudError } from "@/lib/errors";

type Params = ParamsProps<ConnectionTableParams>;

export async function POST(req: Request, { params }: Params) {
  try {
    const { connection, table } = await params;
    const user = await requireConnectionAccess(connection, "write");
    const body = await req.json();
    const entry = await history.entry(body.revisionId, req.signal);
    if (!entry) throw new CrudError("Revision not found", 404);
    const conn = await getConnection(connection);
    if (!conn || entry.connectionId !== conn.id || entry.table !== table) {
      throw new CrudError("Revision does not belong to this table", 403);
    }
    const row = await restoreRowRevision(body.revisionId, { signal: req.signal, actor: user.id });
    return ok({ row });
  } catch (e) {
    return fail(e);
  }
}
