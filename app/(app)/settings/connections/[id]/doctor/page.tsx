"use client";

import type { IdParams } from "@/lib/types/route";
import { useParams } from "next/navigation";
import { useAuth } from "@/components/auth-context";
import { useRequireAccess } from "@/hooks/require-access";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { config } from "@/config/client";
import { useConnection } from "../../../use-connection";
import { DoctorClient } from "./doctor-client";

export default function ConnectionDoctorPage() {
  const { id } = useParams<IdParams>();
  const { isAdmin, loading } = useAuth();
  useRequireAccess(isAdmin, { loading, fallback: "/settings/connections" });

  const { data: connection, isLoading, error } = useConnection(id, { enabled: isAdmin });

  if (loading || !isAdmin) return null;
  if (!config.features.ai) {
    return (
      <Card className="px-6 py-10 text-center">
        <p className="text-[14px] mb-1">AI is not configured</p>
        <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          Set an AI provider API key in the environment to run the doctor (see .env.example).
        </p>
      </Card>
    );
  }
  if (isLoading) {
    return (
      <Card className="p-4 gap-3">
        <Skeleton className="h-5 w-56" />
        <Skeleton className="h-4 w-full max-w-xl" />
        <Skeleton className="h-10 w-40" />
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

  return <DoctorClient connection={connection} />;
}
