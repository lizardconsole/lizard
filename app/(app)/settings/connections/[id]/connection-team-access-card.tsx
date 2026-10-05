"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { request } from "@/lib/request";
import type { ConnectionTeamGrant } from "@/lib/auth/store";

interface ConnectionTeamAccessCardProps {
  connectionId: string;
}

export function ConnectionTeamAccessCard({ connectionId }: ConnectionTeamAccessCardProps) {
  const { data: teamGrants, isLoading } = useQuery<ConnectionTeamGrant[]>({
    queryKey: ["connections", connectionId, "teams"],
    queryFn: ({ signal }) => request<ConnectionTeamGrant[]>(`/api/settings/connections/${connectionId}/teams`, { signal }),
  });

  return (
    <Card className="p-4 gap-2">
      <p className="font-medium text-[14px]" style={{ color: "var(--foreground)" }}>
        Team access
      </p>
      {isLoading ? (
        <Skeleton className="h-8 w-full" />
      ) : teamGrants && teamGrants.length > 0 ? (
        <ul className="space-y-1.5">
          {teamGrants.map((g) => (
            <li key={g.teamId} className="flex items-center justify-between gap-3 text-[13px]">
              <Link href={`/settings/teams/${g.teamId}`} className="hover:underline">
                {g.teamName}
              </Link>
              <Badge variant="secondary">{g.access}</Badge>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          No teams have been granted access to this connection yet.
        </p>
      )}
    </Card>
  );
}
