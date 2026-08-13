import { ok, fail } from "@/lib/api";
import { AuthError, requireConnectionAccess } from "@/lib/auth/session";
import { getExportJob, getConnection, deleteExportJob } from "@/lib/metadata/store";

type Params = { params: Promise<{ jobId: string }> };

// Same auth resolution as status/download/cancel. Only removes a job that's
// no longer in flight — an active one should be cancelled first (its own
// endpoint), not yanked out from under the export still writing its file.
export async function DELETE(_req: Request, { params }: Params) {
  try {
    const { jobId } = await params;
    const job = getExportJob(jobId);
    if (!job) throw new AuthError("Not found", 404);
    const conn = getConnection(job.connectionId);
    if (!conn) throw new AuthError("Not found", 404);
    await requireConnectionAccess(conn.name, "read");

    if (job.status === "queued" || job.status === "running") {
      throw new AuthError("Cancel the export before removing it", 400);
    }
    deleteExportJob(jobId);
    return ok({ deleted: true });
  } catch (e) {
    return fail(e);
  }
}
