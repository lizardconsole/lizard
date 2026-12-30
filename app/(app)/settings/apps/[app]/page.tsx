"use client";

import type { AppParams } from "@/lib/types/route";
import { useParams } from "next/navigation";
import { useAuth } from "@/components/auth-context";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { AppKeys } from "../app-keys";
import { AppOverview } from "../app-overview";
import { ConnectExamples } from "../connect-examples";
import { useApp } from "../hooks";

export default function Page() {
  const { app: id } = useParams<AppParams>();
  const { user } = useAuth();
  const { data: app, error } = useApp(id);

  if (error) return <p className="text-[13px] text-destructive">{error.message}</p>;
  if (!app) return <Skeleton className="h-64 rounded-lg" />;

  const isOwner = app.owner.id === user?.id;

  return (
    <div className="flex flex-col gap-6">
      <AppOverview app={app} isOwner={isOwner} />
      <AppKeys app={app} canCreate={isOwner} />
      {isOwner && (
        <section className="flex flex-col gap-3">
          <h3 className="text-sm font-medium">Connect</h3>
          <Card className="gap-3 p-4">
            <p className="text-sm text-muted-foreground">
              Use this app from AI tools through MCP, or from your own code. The new key window shows these with your key filled in.
            </p>
            <ConnectExamples appKey="<key>" />
          </Card>
        </section>
      )}
    </div>
  );
}
