import { ok, fail } from "@/lib/api";
import { AuthError, requireConnectionAccess } from "@/lib/auth/session";
import { getExportJob, getConnection, updateExportJob } from "@/lib/metadata/store";
import { cancelExportJob } from "@/lib/exports/job-registry";

type Params = { params: Promise<{ jobId: string }> };

// Same auth resolution as status/download (re-derived from the job's own
// fixed connection_id, never trusted from the client). Marks the row
// cancelled immediately for a responsive UI — the detached export in the
// export route also notices its own signal was aborted and reaches the same
// state on its own, so this is a courtesy for the common case (a slow
// client.cancel()/socket-teardown) rather than the only place that sets it.
export async function POST(_req: Request, { params }: Params) {
  try {
    const { jobId } = await params;
    const job = getExportJob(jobId);
    if (!job) throw new AuthError("Not found", 404);
    const conn = getConnection(job.connectionId);
    if (!conn) throw new AuthError("Not found", 404);
    await requireConnectionAccess(conn.name, "read");

    if (job.status !== "queued" && job.status !== "running") {
      return ok({ cancelled: false });
    }
    const found = cancelExportJob(jobId);
    if (!found) {
      // Job row says queued/running but this process holds no controller for
      // it (e.g. a restart since it started) — mark it directly; nothing left
      // to abort.
      updateExportJob(jobId, { status: "cancelled", completed: true });
    }
    return ok({ cancelled: true });
  } catch (e) {
    return fail(e);
  }
}
