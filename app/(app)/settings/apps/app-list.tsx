"use client";

import Link from "next/link";
import { KeyRound, Plus } from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { AppCard } from "./app-card";
import { useApps } from "./hooks";

export function AppList() {
  const { user } = useAuth();
  const { data: apps, error, isPending } = useApps();

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-4">
        <p className="text-[13px] max-w-2xl text-muted-foreground">
          An app lets a script or another tool use Lizard&apos;s API with its own key. It reaches only the connections you choose, never more
          than you can, and its queries are logged under your name.
        </p>
        <Button nativeButton={false} render={<Link href="/settings/apps/create" />}>
          <Plus className="size-3.5" /> New app
        </Button>
      </div>

      {error && <p className="text-[13px] text-destructive">{error.message}</p>}
      {isPending && <Skeleton className="h-24 rounded-lg" />}
      {apps?.length === 0 && (
        <Card className="p-6 items-center text-center gap-2">
          <KeyRound className="size-5 text-muted-foreground" />
          <p className="text-[13px]">No apps yet. Create one, then add a key to it.</p>
        </Card>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {apps?.map((app) => (
          <AppCard key={app.id} app={app} showOwner={app.owner.id !== user?.id} />
        ))}
      </div>
    </div>
  );
}
