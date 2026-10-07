"use client";

import type { IdParams } from "@/lib/types/route";
import { useParams } from "next/navigation";
import { useAuth } from "@/components/auth-context";
import { useRequireAccess } from "@/hooks/require-access";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useConnection } from "../../use-connection";
import { ConnectionHeader } from "./connection-header";
import { ConnectionOverviewCard } from "./connection-overview-card";
import { ConnectionActivityCard } from "./connection-activity-card";
import { ConnectionTeamAccessCard } from "./connection-team-access-card";

export default function ConnectionDetailPage() {
  const { id } = useParams<IdParams>();
  const { isAdmin, loading } = useAuth();
  useRequireAccess(isAdmin, { loading, fallback: "/settings/connections" });

  const { data: connection, isLoading, error } = useConnection(id, { enabled: isAdmin });

  if (loading || !isAdmin) return null;

  if (isLoading) {
    return (
      <Card className="p-4 gap-3">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-10 w-full" />
      </Card>
    );
  }

  if (error || !connection) {
    return (
      <Card className="px-6 py-10 text-center">
        <p className="text-[14px] mb-1">Connection not found</p>
        <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          It may have been removed, or you may not have access to it.
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <ConnectionHeader connection={connection} />

      <div className="grid gap-4 xl:grid-cols-2">
        <ConnectionOverviewCard connection={connection} />
        <ConnectionActivityCard connectionId={connection.id} createdAt={connection.createdAt} />
        <ConnectionTeamAccessCard connectionId={connection.id} />

        {connection.description && (
          <Card className="p-4 gap-2">
            <p className="font-medium text-[14px]" style={{ color: "var(--foreground)" }}>
              Description
            </p>
            <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
              {connection.description}
            </p>
          </Card>
        )}
      </div>
    </div>
  );
}
