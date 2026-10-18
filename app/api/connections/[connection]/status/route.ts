import type { ConnectionParams, ParamsProps } from "@/lib/types/route";
import { ok, fail } from "@/lib/api";
import { getConnection } from "@/lib/metadata/store";
import { testConnection } from "@/app/api/database/postgres/pool";
import { requireConnectionAccess } from "@/lib/auth/session";
import { isAbortError } from "@/lib/errors";
import { cached } from "@/lib/cache";
import { CONNECTION_STATUS_TTL_SECONDS, connectionStatusKey } from "@/app/api/connection-status";

type Params = ParamsProps<ConnectionParams>;

export async function GET(req: Request, { params }: Params) {
  try {
    const { connection } = await params;
    if (req.signal.aborted) {
      return fail.closed("Request cancelled");
    }
    await requireConnectionAccess(connection, "read");
    const conn = await getConnection(connection);
    if (!conn) return fail(new Error("Connection not found"));
    if (req.signal.aborted) {
      return fail.closed("Request cancelled");
    }

    const status = await cached(connectionStatusKey(conn.id), () => testConnection(conn, req.signal), {
      ttl: CONNECTION_STATUS_TTL_SECONDS,
    });
    if (req.signal.aborted) {
      return fail.closed("Request cancelled");
    }
    return ok(status);
  } catch (e) {
    if (req.signal.aborted || isAbortError(e)) {
      return fail.closed("Request cancelled");
    }
    return fail(e);
  }
}
