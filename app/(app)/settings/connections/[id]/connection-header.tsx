"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, Copy, Eraser, FileCode, Lock, MoreHorizontal, Pencil, RefreshCw, ScrollText, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Badge } from "@/components/ui/badge";
import { EngineIcon, ENGINE_LABELS } from "@/components/engine-icon";
import { invalidateConnections } from "@/components/connections/hooks";
import { useConnectionSchemas } from "@/components/browse/hooks";
import { useConfirm } from "@/hooks/alert";
import { useAuth } from "@/components/auth-context";
import { useCurrentLocation } from "@/hooks/redirect";
import { config } from "@/config/client";
import { request } from "@/lib/request";
import { downloadBlob } from "@/lib/csv";
import { search } from "@/lib/query-string";
import { tagChipStyle } from "@/lib/data/tag-colors";
import type { ConnectionRow } from "../../connection-form-state";
import { useConnections } from "../../hooks";
import { ConnectionStatusBadges, ConnectionStatusFailure } from "../connections-tab";

interface ConnectionHeaderProps {
  connection: ConnectionRow;
}

export function ConnectionHeader({ connection }: ConnectionHeaderProps) {
  const router = useRouter();
  const qc = useQueryClient();
  const redirect = useCurrentLocation();
  const isFile = connection.engine === "duckdb";
  const { isAdmin } = useAuth();

  const confirmRemove = useConfirm({
    description: "Lizard forgets this connection and the customizations saved against it. The database itself is never touched.",
    confirmLabel: "Remove connection",
  });

  const deleteMutation = useMutation({
    mutationFn: () => request.del(`/api/settings/connections/${connection.id}`),
    onSuccess: () => {
      useConnections.invalidate(qc);
      invalidateConnections(qc);
      useConnectionSchemas.invalidate(qc);
      router.push("/settings/connections");
    },
  });

  const refreshMutation = useMutation({
    mutationFn: () => request.post(`/api/settings/connections/${connection.id}/refresh`, {}),
    onSuccess: () => {
      useConnectionSchemas.invalidate(qc);
      qc.invalidateQueries({ queryKey: ["schema-meta"] });
      qc.invalidateQueries({ queryKey: ["table-meta"] });
      qc.invalidateQueries({ queryKey: ["connection-catalog"] });
      toast.success("Tables refreshed");
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "Refresh failed"),
  });

  const exportDbmlMutation = useMutation({
    mutationFn: () => request.text(`/api/connections/${encodeURIComponent(connection.name)}/dbml`),
    onSuccess: (dbml) => downloadBlob(dbml, "text/plain;charset=utf-8", `${connection.name}.dbml`),
    onError: (e) => toast.error(e instanceof Error ? e.message : "Schema export failed"),
  });

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="shrink-0 grid place-items-center size-11 rounded-lg border border-border bg-muted">
            <EngineIcon engine={connection.engine} className="size-6" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg font-semibold">{connection.label}</h2>
              {connection.label !== connection.name && (
                <span className="text-[13px] code text-muted-foreground-faint">{connection.name}</span>
              )}
            </div>
            <div className="flex items-center gap-2 flex-wrap mt-1.5">
              <Badge variant="secondary">{ENGINE_LABELS[connection.engine]}</Badge>
              {connection.disabled ? (
                <Badge variant="destructive">disabled</Badge>
              ) : (
                <ConnectionStatusBadges id={connection.id} hasWrite={connection.hasWrite} />
              )}
              {connection.ssl && (
                <Badge variant="secondary">
                  <Lock /> SSL
                </Badge>
              )}
            </div>
            {connection.tags.length > 0 && (
              <div className="flex items-center gap-1 flex-wrap mt-1.5">
                {connection.tags.map((tag) => (
                  <Badge key={tag} variant="secondary" style={tagChipStyle(tag)}>
                    {tag}
                  </Badge>
                ))}
              </div>
            )}
            {!connection.disabled && <ConnectionStatusFailure id={connection.id} />}
            {connection.description && <p className="mt-2 max-w-2xl text-[13px] text-muted-foreground">{connection.description}</p>}
          </div>
        </div>

        <ButtonGroup className="shrink-0 ml-auto">
          <Button variant="secondary" size="sm" nativeButton={false} render={<Link href={`/browse/${connection.name}`} />}>
            <ArrowUpRight /> Browse data
          </Button>
          {config.features.ai && !isFile && (
            <Button
              variant="secondary"
              size="sm"
              nativeButton={false}
              render={<Link href={`/settings/connections/${connection.id}/doctor`} />}
            >
              <Sparkles /> AI doctor
            </Button>
          )}
          {isAdmin && (
            <Button
              variant="secondary"
              size="sm"
              nativeButton={false}
              render={<Link href={`/settings/connections/${connection.id}/edit${search({ redirect })}`} />}
            >
              <Pencil /> Edit
            </Button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button variant="secondary" size="icon-sm" aria-label="More connection actions" title="More actions" />}
            >
              <MoreHorizontal />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuGroup>
                <DropdownMenuLabel>Inspect</DropdownMenuLabel>
                <DropdownMenuItem render={<Link href={`/settings/audit?connection=${connection.id}`} />}>
                  <ScrollText /> Audit log
                </DropdownMenuItem>
                <DropdownMenuItem disabled={refreshMutation.isPending} onClick={() => refreshMutation.mutate()}>
                  <RefreshCw /> Refresh tables
                </DropdownMenuItem>
                {!connection.disabled && (
                  <DropdownMenuItem disabled={exportDbmlMutation.isPending} onClick={() => exportDbmlMutation.mutate()}>
                    <FileCode /> Export schema (DBML)
                  </DropdownMenuItem>
                )}
              </DropdownMenuGroup>
              {isAdmin && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>Manage</DropdownMenuLabel>
                    <DropdownMenuItem render={<Link href={`/settings/connections/create${search({ from: connection.id, redirect })}`} />}>
                      <Copy /> Duplicate
                    </DropdownMenuItem>
                    {!isFile && (
                      <DropdownMenuItem render={<Link href={`/settings/cleanup?connection=${connection.id}`} />}>
                        <Eraser /> Cleanup
                      </DropdownMenuItem>
                    )}
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={async () => {
                      if (!(await confirmRemove(`Remove "${connection.label}"?`))) return;
                      deleteMutation.mutate();
                    }}
                  >
                    <Trash2 /> Remove
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </ButtonGroup>
      </div>
    </div>
  );
}
