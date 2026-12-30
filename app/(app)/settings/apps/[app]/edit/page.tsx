"use client";

import type { AppParams } from "@/lib/types/route";
import { useParams } from "next/navigation";
import { useAuth } from "@/components/auth-context";
import { Skeleton } from "@/components/ui/skeleton";
import { AppForm } from "../../app-form";
import { useApp } from "../../hooks";

export default function Page() {
  const { app: id } = useParams<AppParams>();
  const { user, loading } = useAuth();
  const { data: app, error } = useApp(id);

  if (error) return <p className="text-sm text-destructive">{error.message}</p>;
  if (!app || loading) return <Skeleton className="h-64 rounded-lg" />;
  if (app.owner.id !== user?.id) {
    return <p className="text-sm text-muted-foreground">Only {app.owner.name} can edit this app.</p>;
  }

  return <AppForm key={app.id} app={app} />;
}
