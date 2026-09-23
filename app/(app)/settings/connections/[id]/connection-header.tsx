"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Pencil, Copy, Eraser, Lock, ScrollText, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EngineIcon, ENGINE_LABELS } from "@/components/engine-icon";
import { invalidateConnections } from "@/components/connections/use-connections";
import { useConnectionSchemas } from "@/components/browse/use-connection-schemas";
import { useConfirm } from "@/hooks/alert";
import { useCurrentLocation } from "@/hooks/redirect";
import { config } from "@/config/client";
import { request } from "@/lib/request";
import { search } from "@/lib/query-string";
import { tagChipStyle } from "@/lib/data/tag-colors";
import type { ConnectionRow } from "../../connection-form-state";
import { useConnections } from "../../use-connections";
import { ConnectionStatusBadges, ConnectionStatusFailure } from "../connections-tab";

export function ConnectionHeader({ connection }: { connection: ConnectionRow }) {
  const router = useRouter();
  const qc = useQueryClient();
  const redirect = useCurrentLocation();

  const confirmRemove = useConfirm({
    description:
      "Lizard forgets this connection and the customizations saved against it. The database itself is never touched.",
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

  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex items-start gap-3 min-w-0">
        <div
          className="shrink-0 grid place-items-center size-11 rounded-lg border"
          style={{ borderColor: "var(--border)", background: "var(--muted)" }}
        >
          <EngineIcon engine={connection.engine} className="size-6" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-lg font-semibold">{connection.label}</h2>
            {connection.label !== connection.name && (
              <span className="text-[13px] code" style={{ color: "var(--muted-foreground-faint)" }}>
                {connection.name}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 flex-wrap mt-1.5">
            <Badge variant="secondary">{ENGINE_LABELS[connection.engine]}</Badge>
            {connection.disabled ? (
              <Badge variant="destructive">disabled</Badge>
            ) : (
              <ConnectionStatusBadges id={connection.id} hasWrite={connection.hasWrite} />
            )}
            {!connection.hasWrite && <Badge variant="secondary">read-only</Badge>}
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
        </div>
      </div>

      <div className="flex justify-end gap-2 flex-wrap shrink-0">
        <Button
          variant="secondary"
          size="sm"
          nativeButton={false}
          render={<Link href={`/browse/${connection.name}`} />}
        >
          Browse data
        </Button>
        {config.features.ai && (
          <Button
            variant="secondary"
            size="sm"
            nativeButton={false}
            render={<Link href={`/settings/connections/${connection.id}/doctor`} />}
          >
            <Sparkles /> AI doctor
          </Button>
        )}
        <Button
          variant="secondary"
          size="sm"
          nativeButton={false}
          render={<Link href={`/settings/audit?connection=${connection.id}`} />}
        >
          <ScrollText /> Audit log
        </Button>
        <Button
          variant="secondary"
          size="sm"
          nativeButton={false}
          render={<Link href={`/settings/connections/${connection.id}/edit${search({ redirect })}`} />}
        >
          <Pencil /> Edit
        </Button>
        <Button
          variant="secondary"
          size="sm"
          nativeButton={false}
          render={<Link href={`/settings/connections/create${search({ from: connection.id, redirect })}`} />}
        >
          <Copy /> Duplicate
        </Button>
        <Button
          variant="secondary"
          size="sm"
          nativeButton={false}
          render={<Link href={`/settings/cleanup?connection=${connection.id}`} />}
        >
          <Eraser /> Cleanup
        </Button>
        <Button
          variant="secondary"
          size="sm"
          style={{ color: "var(--destructive)" }}
          onClick={async () => {
            if (!(await confirmRemove(`Remove "${connection.label}"?`))) return;
            deleteMutation.mutate();
          }}
        >
          Remove
        </Button>
      </div>
    </div>
  );
}
