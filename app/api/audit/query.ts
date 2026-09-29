import { z } from "zod";
import { createSearchParams } from "@/lib/handler";
import { AuthError } from "@/lib/auth/session";
import { auditScopeFor, type User } from "@/lib/auth/store";
import { listAudit, countAudit, type AuditFilters } from "@/lib/metadata/store";
import { formatUtcInZone, requestTimezone } from "@/lib/timezone";
import type { AuditRow } from "@/lib/types";

export const MAX_PAGE_SIZE = 200;

export const getAuditQuery = createSearchParams({
  page: z.coerce.number().int().min(0).default(0),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(50),
  actor: z.string().optional(),
  action: z.string().optional(),
  connection: z.string().optional(),
  errorsOnly: z
    .string()
    .optional()
    .transform((v) => v === "true"),
  from: z.string().optional(),
  to: z.string().optional(),
});

export type AuditQuery = ReturnType<typeof getAuditQuery>;

export interface AuditPageResult {
  rows: AuditRow[];
  total?: number;
}

export async function getAuditPage(user: User, query: AuditQuery): Promise<AuditPageResult> {
  const scope = await auditScopeFor(user);
  if (scope && scope.actorIds.length === 0 && scope.connectionIds.length === 0) {
    throw new AuthError("Admins and team managers only", 403);
  }
  const filters: AuditFilters = { errorsOnly: query.errorsOnly };
  if (query.actor) filters.actor = query.actor;
  if (query.action) filters.action = query.action;
  if (query.connection) filters.connection = query.connection;
  if (query.from) filters.from = query.from;
  if (query.to) filters.to = query.to;
  if (scope) filters.scope = scope;

  const filtered = !!(query.actor || query.action || query.connection || query.errorsOnly || query.from || query.to);
  const rows = await listAudit(query.pageSize + 1, query.page * query.pageSize, filters);
  const timezone = await requestTimezone();
  const page: AuditPageResult = {
    rows: rows.map((r) => ({ ...r, created_at: formatUtcInZone(r.created_at, timezone) })),
  };
  if (filtered) page.total = await countAudit(filters);
  return page;
}
