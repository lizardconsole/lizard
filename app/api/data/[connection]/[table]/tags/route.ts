import type { ConnectionTableParams, ParamsProps } from "@/lib/types/route";
import { ok, fail } from "@/lib/api";
import { distinctColumnValues } from "@/app/api/data/crud";
import { requireConnectionAccess } from "@/lib/auth/session";
import { cachedDistinctValues } from "@/lib/data/distinct-values-cache";

type Params = ParamsProps<ConnectionTableParams>;

export async function GET(req: Request, { params }: Params) {
  try {
    const { connection, table } = await params;
    await requireConnectionAccess(connection, "read");
    const url = new URL(req.url);
    const schema = url.searchParams.get("schema") ?? undefined;
    const column = url.searchParams.get("column");
    if (!column) return fail(new Error("column query param is required"));
    const q = url.searchParams.get("q") ?? "";
    const options = await cachedDistinctValues(connection, table, ["column-tags", schema ?? null, column, q], () =>
      distinctColumnValues(connection, schema, table, column, q, { signal: req.signal }),
    );
    return ok(options);
  } catch (e) {
    return fail(e);
  }
}
