"use client";

import type { OwnedResourceCounts } from "@/lib/metadata/store";
import Link from "next/link";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { search } from "@/lib/query-string";
import { AppCard } from "../apps/app-card";
import { useApps } from "../apps/hooks";

interface UserAppsProps {
  userId: string;
}

export function UserApps({ userId }: UserAppsProps) {
  const { data: apps, error, isPending } = useApps(userId);

  return (
    <section className="space-y-3">
      <h3 className="text-sm font-semibold">Apps</h3>
      {error && <p className="text-sm text-destructive">{error.message}</p>}
      {isPending && <Skeleton className="h-20 rounded-lg" />}
      {apps?.length === 0 && <p className="text-sm text-muted-foreground">No apps created.</p>}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {apps?.map((app) => (
          <AppCard key={app.id} app={app} />
        ))}
      </div>
    </section>
  );
}

interface UserDashboardsProps {
  userId: string;
  owned: OwnedResourceCounts;
}

export function UserDashboards({ userId, owned }: UserDashboardsProps) {
  const total = owned.sharedDashboards + owned.privateDashboards;

  return (
    <Card className="flex-row flex-wrap items-center justify-between gap-3 p-5">
      <div>
        <h3 className="text-sm font-semibold">Dashboards</h3>
        <p className="text-sm text-muted-foreground">
          {total === 0 ? "No dashboards created." : `${owned.sharedDashboards} team or public · ${owned.privateDashboards} private`}
        </p>
      </div>
      {total > 0 && (
        <Link href={`/dashboards${search({ owner: userId })}`} className="text-xs text-primary hover:underline">
          View dashboards →
        </Link>
      )}
    </Card>
  );
}
