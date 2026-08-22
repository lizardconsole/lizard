import { z } from "zod";
import { ok, fail, createSearchParams } from "@/lib/api";
import { listAudit } from "@/lib/metadata/store";
import { requireAdmin } from "@/lib/auth/session";
import { formatUtcInZone, requestTimezone } from "@/lib/timezone";
import { AUDIT_READ_RETENTION_DAYS, AUDIT_WRITE_RETENTION_DAYS, AUDIT_MAX_ROWS } from "@/config";

const MAX_PAGE_SIZE = 200;

const getQuery = createSearchParams({
  page: z.coerce.number().int().min(0).default(0),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(50),
  actor: z.string().optional(),
  action: z.string().optional(),
  connection: z.string().optional(),
  // "true" or absent — never a real boolean, since it arrives as a query string.
  errorsOnly: z
    .string()
    .optional()
    .transform((v) => v === "true"),
  from: z.string().optional(),
  to: z.string().optional(),
});

export async function GET(req: Request) {
  try {
    await requireAdmin();
    const query = getQuery(new URL(req.url));
    // One row past the page tells us whether a next page exists — the same
    // trick listRows uses. The exact total is deliberately gone: it needed a
    // `SELECT COUNT(*)` over the whole log, which node:sqlite runs
    // synchronously (16.7ms at 500k rows, blocking the event loop for every
    // other request) on a tab that auto-refreshes every 10 seconds.
    const rows = listAudit(query.pageSize + 1, query.page * query.pageSize, {
      actor: query.actor,
      action: query.action,
      connection: query.connection,
      errorsOnly: query.errorsOnly,
      from: query.from,
      to: query.to,
    });
    const hasMore = rows.length > query.pageSize;
    const pageRows = hasMore ? rows.slice(0, query.pageSize) : rows;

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
