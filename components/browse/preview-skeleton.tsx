"use client";

import { range } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";

interface PreviewSkeletonProps {
  rows?: number;
}

export function PreviewSkeleton({ rows = 5 }: PreviewSkeletonProps) {
  return (
    <div className="space-y-2">
      <Skeleton className="h-3.5 w-2/3" />
      <div className="space-y-1.5">
        {range(0, rows).map((i) => (
          <div key={i} className="flex gap-2">
            <Skeleton className="h-3 w-12" />
            <Skeleton className="h-3 flex-1" />
          </div>
        ))}
      </div>
    </div>
  );
}
