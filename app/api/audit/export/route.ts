import { fail } from "@/lib/api";
import { AuthError } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";
import { readFeatureFlags } from "@/lib/flags";
import { listAudit, type AuditFilters, type AuditRow } from "@/lib/metadata/audit";
import { formatUtcInZone, requestTimezone } from "@/lib/timezone";
import { toCsvLine } from "@/lib/csv";
import { auditFilters, getAuditQuery } from "../query";

const BATCH_SIZE = 1000;
const HEADER = ["when", "actor", "app", "action", "connections", "sql", "rows", "duration_ms", "error"];

function connectionNames(row: AuditRow): string {
  try {
    return (JSON.parse(row.connection_names ?? "[]") as string[]).join(", ");
  } catch {
    return "";
  }
}

function csvRow(row: AuditRow, timezone: string): string {
  return toCsvLine([
    formatUtcInZone(row.created_at, timezone),
    row.actor_email ?? row.actor,
    row.app_name ?? row.app_id ?? "",
    row.action,
    connectionNames(row),
    row.sql ?? "",
    row.row_count?.toString() ?? "",
    row.duration_ms?.toString() ?? "",
    row.error ?? "",
  ]);
}

async function* csvLines(filters: AuditFilters, timezone: string, signal: AbortSignal): AsyncGenerator<string> {
  yield `${toCsvLine(HEADER)}\r\n`;
  let beforeId: number | undefined;
  while (!signal.aborted) {
    const rows = await listAudit(BATCH_SIZE, 0, beforeId === undefined ? filters : { ...filters, beforeId });
    if (rows.length === 0) return;
    yield rows.map((row) => `${csvRow(row, timezone)}\r\n`).join("");
    if (rows.length < BATCH_SIZE) return;
    beforeId = rows.at(-1)!.id;
  }
}

export async function GET(req: Request) {
  try {
    const user = await permission.anyTeam("manager");
    if (!readFeatureFlags().export) throw new AuthError("Export is not enabled", 403);
    const timezone = await requestTimezone();
    const filters = await auditFilters(user, getAuditQuery(req), timezone);
    const lines = csvLines(filters, timezone, req.signal);
    const encoder = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const next = await lines.next();
        if (next.done) controller.close();
        else controller.enqueue(encoder.encode(next.value));
      },
      async cancel() {
        await lines.return(undefined);
      },
    });
    return new Response(body, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="audit-log.csv"',
      },
    });
  } catch (e) {
    return fail(e);
  }
}
