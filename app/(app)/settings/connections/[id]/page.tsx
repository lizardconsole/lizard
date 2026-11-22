"use client";

import type { IdParams } from "@/lib/types/route";
import { useParams } from "next/navigation";
import { useAuth } from "@/components/auth-context";
import { usePermission } from "@/hooks/permission";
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
  const { loading } = useAuth();
  const { isAdmin, canManage } = usePermission();
  useRequireAccess(canManage, { loading, fallback: "/settings/connections" });

  const { data: connection, isLoading, error } = useConnection(id, { enabled: canManage });

  if (loading || !canManage) return null;

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-12 w-72" />
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
          <Skeleton className="h-80 rounded-xl" />
          <Skeleton className="h-96 rounded-xl" />
        </div>
      </div>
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

  if (!connection.managed) {
    return (
      <Card className="px-6 py-10 text-center">
        <p className="text-[14px] mb-1">You don&apos;t manage this connection</p>
        <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          Connection settings are available to admins and to managers of a team that has this connection.
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <ConnectionHeader connection={connection} />

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <div className="space-y-4">
          <ConnectionOverviewCard connection={connection} />
          {isAdmin && <ConnectionTeamAccessCard connectionId={connection.id} />}
        </div>
        <ConnectionActivityCard connectionId={connection.id} createdAt={connection.createdAt} />
      </div>
    </div>
  );
}
