import type { IdParams, ParamsProps } from "@/lib/types/route";
import { ok, fail } from "@/lib/api";
import { CrudError } from "@/lib/errors";
import { getConnection } from "@/lib/metadata/store";
import { invalidateCatalog } from "@/lib/introspect/catalog";
import { permission } from "@/lib/auth/permission";
import { closePools } from "@/app/api/database/duckdb/pool";
import { invalidateLakeTables } from "@/app/api/database/duckdb/storage-tables";

type Params = ParamsProps<IdParams>;

export async function POST(_req: Request, { params }: Params) {
  try {
    const { id } = await params;
    await permission.connection(id, "read");
    const conn = await getConnection(id);
    if (!conn) throw new CrudError("Connection not found", 404);
    if (conn.engine === "duckdb") {
      await invalidateLakeTables(conn);
      closePools(conn.id);
    }
    invalidateCatalog(conn.id);
    return ok({ refreshed: true });
  } catch (e) {
    return fail(e);
  }
}
