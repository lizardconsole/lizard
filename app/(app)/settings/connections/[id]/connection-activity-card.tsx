"use client";

import type { PagedRows } from "@/lib/types/route";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import { TriangleAlert } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { request } from "@/lib/request";
import type { AuditRow } from "@/lib/types";
import { actorLabel } from "../../audit/audit-tab";

interface ConnectionActivityCardProps {
  connectionId: string;
  createdAt: string;
}

export function ConnectionActivityCard({ connectionId, createdAt }: ConnectionActivityCardProps) {
  const { data: recentAudit, isLoading } = useQuery<PagedRows<AuditRow>>({
    queryKey: ["audit", "recent", connectionId],
    queryFn: ({ signal }) => request.page<AuditRow>("/api/audit", { params: { connection: connectionId, page: 0, pageSize: 8 }, signal }),
  });

  return (
    <Card className="p-4 gap-2 row-span-2">
      <div className="flex items-center justify-between gap-3">
        <p className="font-medium text-[14px]" style={{ color: "var(--foreground)" }}>
          Activity
        </p>
        <span className="text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
          Created {formatDistanceToNow(new Date(createdAt), { addSuffix: true })}
        </span>
      </div>
      {isLoading ? (
        <Skeleton className="h-8 w-full" />
      ) : recentAudit && recentAudit.rows.length > 0 ? (
        <>
          <ul className="divide-y" style={{ borderColor: "var(--border)" }}>
            {recentAudit.rows.map((row) => (
              <li key={row.id} className="flex items-center justify-between gap-3 py-2 text-[13px]">
                <div className="min-w-0">
                  <span className="truncate">{actorLabel(row)}</span> <span style={{ color: "var(--muted-foreground)" }}>{row.action}</span>
                  {row.error && <TriangleAlert className="inline size-3 ml-1" style={{ color: "var(--destructive)" }} />}
                </div>
                <span className="shrink-0 text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
                  {formatDistanceToNow(new Date(row.created_at), { addSuffix: true })}
                </span>
              </li>
            ))}
          </ul>
          <Link
            href={`/settings/audit?connection=${connectionId}`}
            className="self-end text-[12.5px] hover:underline"
            style={{ color: "var(--primary)" }}
          >
            View all {recentAudit.total.toLocaleString()} entries →
          </Link>
        </>
      ) : (
        <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          Nothing logged for this connection yet.
        </p>
      )}
    </Card>
  );
}
