"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Users } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { request } from "@/lib/request";
import type { Access, ConnectionTeamGrant } from "@/lib/auth/store";

const ACCESS_LABEL: Record<Access, string> = { read: "Read", write: "Read & write" };

const ACCESS_COLOR: Record<Access, string> = { read: "var(--muted-foreground-faint)", write: "var(--success)" };

interface ConnectionTeamAccessCardProps {
  connectionId: string;
}

export function ConnectionTeamAccessCard({ connectionId }: ConnectionTeamAccessCardProps) {
  const { data: teamGrants, isLoading } = useQuery<ConnectionTeamGrant[]>({
    queryKey: ["connections", connectionId, "teams"],
    queryFn: ({ signal }) => request<ConnectionTeamGrant[]>(`/api/settings/connections/${connectionId}/teams`, { signal }),
  });

  return (
    <Card className="gap-0 p-5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-[14px] font-semibold">
          Team access
          {teamGrants && (
            <span className="rounded-full bg-muted px-2 py-px text-[11.5px] font-medium tabular-nums text-muted-foreground">
              {teamGrants.length}
            </span>
          )}
        </h3>
        <Link href="/settings/teams" className="text-[12px] hover:underline" style={{ color: "var(--primary)" }}>
          All teams
        </Link>
      </div>
      {isLoading ? (
        <Skeleton className="h-16 w-full" />
      ) : teamGrants && teamGrants.length > 0 ? (
        <ul className="-mx-2">
          {teamGrants.map((g) => (
            <li key={g.teamId}>
              <Link
                href={`/settings/teams/${g.teamId}?tab=connections`}
                className="group flex items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] transition-colors hover:bg-muted/60"
              >
                <Users className="size-3.5 shrink-0" style={{ color: "var(--muted-foreground)" }} />
                <span className="min-w-0 flex-1 truncate">{g.teamName}</span>
                <span className="flex shrink-0 items-center gap-1.5 text-[12px]" style={{ color: "var(--muted-foreground)" }}>
                  <span className="size-1.5 rounded-full" style={{ background: ACCESS_COLOR[g.access] }} />
                  {ACCESS_LABEL[g.access]}
                </span>
                <ChevronRight className="size-3.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-60" />
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          No team can reach this connection yet. Grant it from a team&apos;s Connection access tab.
        </p>
      )}
    </Card>
  );
}
