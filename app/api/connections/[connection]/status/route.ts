import { ok, fail } from "@/lib/api";
import { getConnection } from "@/lib/metadata/store";
import { testConnection } from "@/app/api/database/postgres/pool";
import { requireConnectionAccess } from "@/lib/auth/session";

type Params = { params: Promise<{ connection: string }> };

// Per-connection health probe, split out of the connection list so the list
// paints immediately and each connection's read/write status streams in
// separately (the client fires these in parallel). A slow or unreachable
// database now only delays its own badge, not the whole page.
export async function GET(_req: Request, { params }: Params) {
  try {
    const { connection } = await params;
    await requireConnectionAccess(connection, "read");
    const conn = getConnection(connection);
    if (!conn) return fail(new Error("Connection not found"));
    const status = await testConnection(conn).catch(() => ({ read: "unreachable", write: null }));
    return ok(status);
  } catch (e) {
    return fail(e);
  }
}
