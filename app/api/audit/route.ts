import { ok, fail } from "@/lib/api";
import { listAudit } from "@/lib/metadata/store";
import { requireAdmin } from "@/lib/auth/session";
import { formatUtcInZone, requestTimezone } from "@/lib/timezone";
import { AUDIT_READ_RETENTION_DAYS, AUDIT_WRITE_RETENTION_DAYS, AUDIT_MAX_ROWS } from "@/config";

const MAX_PAGE_SIZE = 200;

export async function GET(req: Request) {
  try {
    await requireAdmin();
    const url = new URL(req.url);
    const page = Math.max(0, Number(url.searchParams.get("page")) || 0);
    const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Number(url.searchParams.get("pageSize")) || 50));
    // One row past the page tells us whether a next page exists — the same
    // trick listRows uses. The exact total is deliberately gone: it needed a
    // `SELECT COUNT(*)` over the whole log, which node:sqlite runs
    // synchronously (16.7ms at 500k rows, blocking the event loop for every
    // other request) on a tab that auto-refreshes every 10 seconds.
    const rows = listAudit(pageSize + 1, page * pageSize, {
      actor: url.searchParams.get("actor") ?? undefined,
      action: url.searchParams.get("action") ?? undefined,
      connection: url.searchParams.get("connection") ?? undefined,
      errorsOnly: url.searchParams.get("errorsOnly") === "true",
    });
    const hasMore = rows.length > pageSize;
    const pageRows = hasMore ? rows.slice(0, pageSize) : rows;

    // Rendered here, not by the client: the metadata store is SQLite, which
    // has no session timezone to do it the way the SQL engines do.
    const timezone = await requestTimezone();

    return ok({
      rows: pageRows.map((r) => ({ ...r, created_at: formatUtcInZone(r.created_at, timezone) })),
      hasMore,
      // Surfaced so the tab can say what the log does *not* contain — an
      // absence of old entries must not read as an absence of activity.
      retention: {
        readDays: AUDIT_READ_RETENTION_DAYS,
        writeDays: AUDIT_WRITE_RETENTION_DAYS,
        maxRows: AUDIT_MAX_ROWS,
      },
    });
  } catch (e) {
    return fail(e);
  }
}
