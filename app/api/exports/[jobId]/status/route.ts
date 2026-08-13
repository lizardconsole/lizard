import { ok, fail } from "@/lib/api";
import { AuthError, requireConnectionAccess } from "@/lib/auth/session";
import { getExportJob, getConnection } from "@/lib/metadata/store";

type Params = { params: Promise<{ jobId: string }> };

// Access is re-derived from the job's own fixed connection_id, never trusted
// from anything the client supplies at poll time — the job already fixed its
// scope at creation (see the export route), and a connection deleted or
// access revoked since then should fail closed here too.
export async function GET(_req: Request, { params }: Params) {
  try {
    const { jobId } = await params;
    const job = getExportJob(jobId);
    if (!job) throw new AuthError("Not found", 404);
    const conn = getConnection(job.connectionId);
    if (!conn) throw new AuthError("Not found", 404);
    await requireConnectionAccess(conn.name, "read");

    return ok({ status: job.status, rowCount: job.rowCount, error: job.error });
  } catch (e) {
    return fail(e);
  }
}
