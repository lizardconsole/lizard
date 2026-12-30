"use client";

import type { AppDetail } from "@/lib/types/app";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { KeyRound, Pencil } from "lucide-react";
import { request } from "@/lib/request";
import { useConfirm } from "@/hooks/alert";
import { useRedirect } from "@/hooks/redirect";
import { Button } from "@/components/button";
import { useConnectionLookup } from "@/components/connections/hooks";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { useApps } from "./hooks";

interface AppOverviewProps {
  app: AppDetail;
  isOwner: boolean;
}

export function AppOverview({ app, isOwner }: AppOverviewProps) {
  const qc = useQueryClient();
  const redirect = useRedirect();
  const confirmDelete = useConfirm({ confirmLabel: "Delete app", destructive: true });
  const { byName } = useConnectionLookup(app.connections);

  async function remove() {
    if (!(await confirmDelete(`Delete "${app.name}"?`, { description: "Its keys stop working right away." }))) return;
    await request.del(`/api/apps/${app.id}`);
    await redirect("/settings/apps");
    await useApps.invalidate(qc);
  }

  return (
    <Card className="p-4 gap-3">
      <div className="flex items-center gap-2 min-w-0">
        <KeyRound className="size-4 shrink-0" />
        <h2 className="font-medium truncate">{app.name}</h2>
        <Badge variant="secondary" className="shrink-0 capitalize">
          {app.role}
        </Badge>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {isOwner && (
            <Button variant="outline" size="sm" icon={Pencil} nativeButton={false} render={<Link href={`/settings/apps/${app.id}/edit`} />}>
              Edit
            </Button>
          )}
          <Button variant="destructive" size="sm" onClick={remove}>
            Delete
          </Button>
        </div>
      </div>
      {app.effectiveRole !== app.role && (
        <p className="text-xs text-muted-foreground">
          Works as a {app.effectiveRole} for now, because its owner no longer has the {app.role} role on a team.
        </p>
      )}
      {!isOwner && (
        <p className="text-xs text-muted-foreground">
          Owned by{" "}
          <Link href={`/settings/users/${app.owner.id}`} className="hover:underline">
            {app.owner.name}
          </Link>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        {app.connections.map((id) => (
          <Badge key={id} variant="outline">
            {byName.get(id)?.label ?? id}
          </Badge>
        ))}
      </div>
    </Card>
  );
}
