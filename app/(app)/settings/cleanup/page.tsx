import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { Card } from "@/components/ui/card";
import { CleanupClient } from "./cleanup-client";

export const metadata: Metadata = { title: "Cleanup" };

function CleanupFallback() {
  return (
    <div className="space-y-4">
      <Card className="p-4 gap-3">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-20 w-full" />
      </Card>
      <Card className="p-4 gap-3">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-40 w-full" />
      </Card>
    </div>
  );
}

export default function CleanupPage() {
  return (
    <Suspense fallback={<CleanupFallback />}>
      <CleanupClient />
    </Suspense>
  );
}
