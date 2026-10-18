import type { ConnectionTableParams, ParamsProps } from "@/lib/types/route";
import { ok, fail } from "@/lib/api";
import { distinctColumnValues } from "@/app/api/data/crud";
import { requireConnectionAccess } from "@/lib/auth/session";
import { cached, hashKey } from "@/lib/cache";
import { DISTINCT_VALUES_TTL_SECONDS } from "../distinct-values-cache";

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
    const options = await cached(
      ["column-tags", hashKey(connection, schema ?? null, table, column, q)],
      () => distinctColumnValues(connection, schema, table, column, q, { signal: req.signal }),
      { ttl: DISTINCT_VALUES_TTL_SECONDS },
    );
    return ok(options);
  } catch (e) {
    return fail(e);
  }
}
