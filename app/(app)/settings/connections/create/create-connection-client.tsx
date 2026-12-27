"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/components/auth-context";
import { useRequireAccess } from "@/hooks/require-access";
import { useRedirect, useRedirectTarget, withSearchParam } from "@/hooks/redirect";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { config } from "@/config/client";
import { lakeStorageFormat } from "@/lib/storage-formats";
import { ConnectionPageForm } from "../connection-page-form";
import { useConnection } from "../../hooks";
import type { ConnectionRow } from "../../connection-form-state";

function savedConnectionHref({ id, engine, host }: ConnectionRow): string {
  const isSingleFile = engine === "duckdb" && !lakeStorageFormat(host);
  if (!config.features.ai || isSingleFile) return "/settings/connections";
  return `/settings/connections/${id}/doctor`;
}

export function CreateConnectionClient() {
  const { isAdmin, loading } = useAuth();
  const params = useSearchParams();
  const from = params.get("from");
  const returnsWithCreated = params.has("redirect") && !from;
  const redirect = useRedirect();
  const backHref = useRedirectTarget("/settings/connections");
  const router = useRouter();
  useRequireAccess(isAdmin, { loading, fallback: "/settings/connections" });

  const { data: source, isLoading } = useConnection(from ?? undefined, { enabled: isAdmin });

  if (loading || !isAdmin) return null;
  if (from && isLoading) {
    return (
      <Card className="p-4 gap-3">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </Card>
    );
  }

  const initial: ConnectionRow | undefined = source ? { ...source, name: `${source.name}-copy` } : undefined;

  return (
    <ConnectionPageForm
      mode="create"
      title={initial ? `Duplicate “${source?.label}”` : "Add connection"}
      description="Paste a connection URI or fill the fields, test it, then Lizard introspects every schema and makes the database browsable, editable and queryable."
      initial={initial}
      onCancel={() => redirect("/settings/connections")}
      onSaved={(connection) => {
        if (returnsWithCreated) return router.push(withSearchParam(backHref, "created", connection.id));
        return redirect(savedConnectionHref(connection));
      }}
    />
  );
}
