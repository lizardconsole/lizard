"use client";

import type { AppParams } from "@/lib/types/route";
import { useParams } from "next/navigation";
import { useAuth } from "@/components/auth-context";
import { Skeleton } from "@/components/ui/skeleton";
import { AppForm } from "../app-form";
import { AppKeys } from "../app-keys";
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
      <AppForm key={app.id} app={app} readOnly={!isOwner} />
      <AppKeys app={app} canCreate={isOwner} />
    </div>
  );
}
