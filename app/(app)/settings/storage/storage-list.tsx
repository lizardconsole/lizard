"use client";

import Link from "next/link";
import { HardDrive, Plus } from "lucide-react";
import { STORAGE_PROVIDER_LABELS } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useStorages } from "./use-storages";

export function StorageList() {
  const { data: storages, error, isPending } = useStorages();

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-4">
        <p className="text-[13px] max-w-2xl" style={{ color: "var(--muted-foreground)" }}>
          A storage is a bucket, container or folder plus the credentials to read it. Anything in Lizard that points at a file under its
          location uses these credentials, picking the storage with the longest matching location.
        </p>
        <Button nativeButton={false} render={<Link href="/settings/storage/create" />}>
          <Plus className="size-3.5" /> New storage
        </Button>
      </div>

      {error && (
        <p className="text-[13px]" style={{ color: "var(--destructive)" }}>
          {error.message}
        </p>
      )}
      {isPending && <Skeleton className="h-24 rounded-lg" />}
      {storages?.length === 0 && (
        <Card className="p-6 items-center text-center gap-2">
          <HardDrive className="size-5" style={{ color: "var(--muted-foreground)" }} />
          <p className="text-[13px]">No storage yet. Add an S3 bucket, an Azure container, a Google Cloud bucket or a local folder.</p>
        </Card>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {storages?.map((s) => (
          <Link key={s.id} href={`/settings/storage/${s.id}`}>
            <Card className="h-full px-5 py-4 gap-2 transition-shadow hover:ring-1 hover:ring-primary">
              <div className="flex items-center gap-2 min-w-0">
                <HardDrive className="size-4 shrink-0" />
                <span className="font-medium truncate">{s.label || s.name}</span>
                <Badge variant="secondary" className="ml-auto shrink-0">
                  {STORAGE_PROVIDER_LABELS[s.provider]}
                </Badge>
              </div>
              <code className="text-[12px] truncate" title={s.location}>
                {s.location}
              </code>
              {s.label && (
                <span className="text-[11.5px]" style={{ color: "var(--muted-foreground)" }}>
                  {s.name}
                </span>
              )}
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
