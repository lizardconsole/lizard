import { Skeleton } from "@/components/ui/skeleton";
import { Card } from "@/components/ui/card";

export function ConnectionCardSkeleton() {
  return (
    <Card className="p-0">
      <div className="px-5 py-4 flex items-start gap-3">
        <Skeleton className="size-10 shrink-0 rounded-lg" />
        <div className="flex-1">
          <div className="flex items-center gap-2">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-5 w-16 rounded-4xl" />
          </div>
          <Skeleton className="h-3 w-40 mt-2" />
          <Skeleton className="h-2.5 w-20 mt-3" />
        </div>
      </div>
    </Card>
  );
}
