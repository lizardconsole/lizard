"use client";

import Link from "next/link";
import { Edit, EllipsisVertical, Pin, PinOff, Settings2, Trash2 } from "lucide-react";
import type { DashboardSummary, WithPermissionSet } from "@/lib/types";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useDashboardPin } from "@/components/charts/hooks";

interface DashboardCardMenuProps {
  dashboard: WithPermissionSet<DashboardSummary>;
  onDelete(): void;
}

export function DashboardCardMenu({ dashboard, onDelete }: DashboardCardMenuProps) {
  const pin = useDashboardPin(dashboard.id);
  const { pinned, permissions } = dashboard;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon-sm" aria-label={`Actions for "${dashboard.name}"`} title="Actions" />}
      >
        <EllipsisVertical className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        {permissions.has("edit") && (
          <>
            <DropdownMenuItem render={<Link href={`/dashboards/${dashboard.id}?edit=true`} />}>
              <Edit />
              Edit dashboard
            </DropdownMenuItem>
            <DropdownMenuItem render={<Link href={`/dashboards/${dashboard.id}/settings`} />}>
              <Settings2 />
              Settings
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem disabled={pin.isPending} onClick={() => pin.mutate(!pinned)}>
          {pinned ? <PinOff /> : <Pin />}
          {pinned ? "Unpin" : "Pin to sidebar"}
        </DropdownMenuItem>
        {permissions.has("manage") && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={onDelete}>
              <Trash2 />
              Delete dashboard
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
