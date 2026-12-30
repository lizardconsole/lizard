"use client";

import type { IdParams } from "@/lib/types/route";
import { useParams } from "next/navigation";
import { Skeleton } from "@/components/ui/skeleton";
import { ActivityCard } from "../../activity-card";
import { useUserDetail } from "../../hooks";
import { UserOverview } from "../user-overview";
import { UserApps, UserDashboards } from "../user-resources";

export default function Page() {
  const { id } = useParams<IdParams>();
  const { data: user, error } = useUserDetail(id);

  if (error) return <p className="text-sm text-destructive">{error.message}</p>;
  if (!user) return <Skeleton className="h-64 rounded-lg" />;

  return (
    <div className="flex flex-col gap-6">
      <UserOverview user={user} />
      {user.owned && (
        <>
          <UserApps userId={user.id} />
          <UserDashboards userId={user.id} owned={user.owned} />
        </>
      )}
      <ActivityCard filter={{ actor: user.id }} addedAt={user.createdAt} emptyText="Nothing logged for this person yet." />
    </div>
  );
}
