import { ok, fail } from "@/lib/api";
import { AuthError, requireConnectionAccess } from "@/lib/auth/session";
import { getExportJob, getConnection, updateExportJob } from "@/lib/metadata/store";
import { cancelExportJob } from "@/lib/exports/job-registry";

type Params = { params: Promise<{ jobId: string }> };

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
      updateExportJob(jobId, { status: "cancelled", completed: true });
    }
    return ok({ cancelled: true });
  } catch (e) {
    return fail(e);
  }
}
