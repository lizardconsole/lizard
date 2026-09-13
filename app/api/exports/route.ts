import { ok, fail } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { listExportJobsForUser, getConnection } from "@/lib/metadata/store";
import { formatUtcInZone, requestTimezone } from "@/lib/timezone";

export async function GET() {
  try {
    const user = await requireUser();
    const jobs = listExportJobsForUser(user.id);
    const timezone = await requestTimezone();
    return ok(
      jobs.map((j) => ({
        id: j.id,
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
