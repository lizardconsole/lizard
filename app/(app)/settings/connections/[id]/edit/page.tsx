"use client";

import type { IdParams } from "@/lib/types/route";
import { useParams } from "next/navigation";
import { useAuth } from "@/components/auth-context";
import { useRequireAccess } from "@/hooks/require-access";
import { useRedirect } from "@/hooks/redirect";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ConnectionPageForm } from "../../connection-page-form";
import { useConnection } from "../../../use-connection";

export default function EditConnectionPage() {
  const { id } = useParams<IdParams>();
  const { isAdmin, loading } = useAuth();
  const redirect = useRedirect();
  useRequireAccess(isAdmin, { loading, fallback: "/settings/connections" });

  const { data: connection, isLoading, error } = useConnection(id, { enabled: isAdmin });

  if (loading || !isAdmin) return null;
  if (isLoading) {
    return (
      <Card className="p-4 gap-3">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </Card>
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

  return (
    <ConnectionPageForm
      mode="edit"
      title={`Edit “${connection.label}”`}
      description="Passwords stay unchanged unless you type a new one. Saving re-tests the connection and refreshes its catalog."
      initial={connection}
      onCancel={() => redirect("/settings/connections")}
      onSaved={() => redirect("/settings/connections")}
    />
  );
}
