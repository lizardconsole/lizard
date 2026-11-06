"use client";

import type { PagedRows } from "@/lib/types/route";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { request } from "@/lib/request";
import type { AuditRow } from "@/lib/types";
import { actorLabel } from "../../audit/audit-tab";

const RECENT_COUNT = 10;

function ago(iso: string): string {
  return formatDistanceToNow(new Date(iso), { addSuffix: true });
}

function details(row: AuditRow): string[] {
  const parts = [actorLabel(row), row.action];
  if (row.row_count != null) parts.push(`${row.row_count.toLocaleString()} row${row.row_count === 1 ? "" : "s"}`);
  if (row.duration_ms != null) parts.push(`${row.duration_ms.toLocaleString()} ms`);
  return parts;
}

interface ActivityRowProps {
  row: AuditRow;
}

function ActivityRow({ row }: ActivityRowProps) {
  const failed = !!row.error;
  return (
    <li className="flex gap-3 py-2.5">
      <span
        className="mt-1.5 size-2 shrink-0 rounded-full"
        style={{ background: failed ? "var(--destructive)" : "var(--success)" }}
        aria-label={failed ? "Failed" : "Succeeded"}
      />
      <div className="min-w-0 flex-1">
        <p className="code truncate text-[12.5px]" title={row.sql ?? undefined}>
          {row.sql ?? row.action}
        </p>
        <p className="mt-0.5 truncate text-[12px]" style={{ color: failed ? "var(--destructive)" : "var(--muted-foreground)" }}>
          {failed ? row.error : details(row).join(" · ")}
        </p>
      </div>
      <span className="shrink-0 text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
        {ago(row.created_at)}
      </span>
    </li>
  );
}

interface ConnectionActivityCardProps {
  connectionId: string;
  createdAt: string;
}

export function ConnectionActivityCard({ connectionId, createdAt }: ConnectionActivityCardProps) {
  const { data: recentAudit, isLoading } = useQuery<PagedRows<AuditRow>>({
    queryKey: ["audit", "recent", connectionId],
    queryFn: ({ signal }) =>
      request.page<AuditRow>("/api/audit", { params: { connection: connectionId, page: 0, pageSize: RECENT_COUNT }, signal }),
  });

  return (
    <Card className="gap-0 p-5">
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <h3 className="text-[14px] font-semibold">Recent activity</h3>
        <span className="text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
          Added {ago(createdAt)}
        </span>
      </div>
      {isLoading ? (
        <div className="space-y-2 pt-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      ) : recentAudit && recentAudit.rows.length > 0 ? (
        <>
          <ul className="divide-y">
            {recentAudit.rows.map((row) => (
              <ActivityRow key={row.id} row={row} />
            ))}
          </ul>
          {recentAudit.total > recentAudit.rows.length && (
            <Link
              href={`/settings/audit?connection=${connectionId}`}
              className="mt-2 self-end text-[12.5px] hover:underline"
              style={{ color: "var(--primary)" }}
            >
              View all {recentAudit.total.toLocaleString()} in the audit log →
            </Link>
          )}
        </>
      ) : (
        <p className="py-6 text-center text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          Nothing logged for this connection yet.
        </p>
      )}
    </Card>
  );
}
