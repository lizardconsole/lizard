import type { ConnectionTableParams, ParamsProps } from "@/lib/types/route";
import { ok, fail } from "@/lib/api";
import { listHistoryForTable, listHistoryForRow } from "@/app/api/data/crud";
import { requireConnectionAccess } from "@/lib/auth/session";

type Params = ParamsProps<ConnectionTableParams>;

export async function GET(req: Request, { params }: Params) {
  try {
    const { connection, table } = await params;
    await requireConnectionAccess(connection, "read");
    const url = new URL(req.url);
    const schema = url.searchParams.get("schema") ?? undefined;
    const pkParam = url.searchParams.get("pk");
    const revisions = pkParam
      ? await listHistoryForRow(connection, schema, table, JSON.parse(pkParam), { signal: req.signal })
      : await listHistoryForTable(connection, schema, table, undefined, { signal: req.signal });
    return ok({ revisions });
  } catch (e) {
    return fail(e);
  }
}
