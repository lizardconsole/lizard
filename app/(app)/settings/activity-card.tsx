"use client";

import type { PagedRows } from "@/lib/types/route";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { search } from "@/lib/query-string";
import { request } from "@/lib/request";
import type { AuditRow } from "@/lib/metadata/audit";
import { actorLabel } from "./audit/audit-tab";
import { QueryTooltip } from "./query-tooltip";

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
        <div className="text-xs">{row.sql ? <QueryTooltip query={row.sql} /> : <span className="code">{row.action}</span>}</div>
        <p className="mt-0.5 truncate text-xs" style={{ color: failed ? "var(--destructive)" : "var(--muted-foreground)" }}>
          {failed ? row.error : details(row).join(" · ")}
        </p>
      </div>
      <span className="shrink-0 text-xs text-muted-foreground-faint">{ago(row.created_at)}</span>
    </li>
  );
}

export interface ActivityFilter {
  connection?: string;
  actor?: string;
}

interface ActivityCardProps {
  filter: ActivityFilter;
  addedAt: string;
  emptyText: string;
}

export function ActivityCard({ filter, addedAt, emptyText }: ActivityCardProps) {
  const { data: recent, isLoading } = useQuery<PagedRows<AuditRow>>({
    queryKey: ["audit", "recent", filter],
    queryFn: ({ signal }) => request.page<AuditRow>("/api/audit", { params: { ...filter, page: 0, pageSize: RECENT_COUNT }, signal }),
  });
  const rows = recent?.rows.slice(0, RECENT_COUNT) ?? [];

  return (
    <Card className="gap-0 p-5">
      <div className="mb-1 flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold">Recent activity</h3>
        <span className="text-xs text-muted-foreground-faint">Added {ago(addedAt)}</span>
      </div>
      {isLoading && (
        <div className="space-y-2 pt-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      )}
      {!isLoading && rows.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">{emptyText}</p>}
      <ul className="divide-y">
        {rows.map((row) => (
          <ActivityRow key={row.id} row={row} />
        ))}
      </ul>
      {recent && recent.total > rows.length && (
        <Link href={`/settings/audit${search({ ...filter })}`} className="mt-2 self-end text-xs hover:underline text-primary">
          View all {recent.total.toLocaleString()} in the audit log →
        </Link>
      )}
    </Card>
  );
}
