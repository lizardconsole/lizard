import { ok, fail } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { listExportJobsForUser, getConnection } from "@/lib/metadata/store";
import { formatUtcInZone, requestTimezone } from "@/lib/timezone";

// A user's own export job history — the Exports settings tab. No connection
// access re-check here (unlike status/download): this only lists jobs *this*
// user already created, which is safe to show regardless of whether their
// access to that connection has since changed — the download route is where
// current access actually matters.
export async function GET() {
  try {
    const user = await requireUser();
    const jobs = listExportJobsForUser(user.id);
    // Stored UTC by SQLite, which has no session timezone to convert it — so
    // it's rendered here, like the audit log's.
    const timezone = await requestTimezone();
    return ok(
      jobs.map((j) => ({
        id: j.id,
        // A connection that's since been renamed/deleted keeps its id rather
        // than vanishing from the list — same convention the audit log uses.
        connectionName: getConnection(j.connectionId)?.label ?? j.connectionId,
        schema: j.schema,
        table: j.table,
        format: j.format,
        rowLimit: j.rowLimit,
        status: j.status,
        rowCount: j.rowCount,
        error: j.error,
        createdAt: formatUtcInZone(j.createdAt, timezone),
        completedAt: j.completedAt ? formatUtcInZone(j.completedAt, timezone) : j.completedAt,
      })),
    );
  } catch (e) {
    return fail(e);
  }
}
