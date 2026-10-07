import { Skeleton } from "@/components/ui/skeleton";
import { range } from "@/lib/utils";

const COLUMN_WIDTHS = ["w-16", "w-40", "w-28", "w-24", "w-32", "w-20"];
const ROW_COUNT = 10;

export function TableSkeleton() {
  return (
    <div className="container" aria-busy="true" aria-label="Loading table">
      <Skeleton className="mb-4 h-4 w-64" />
      <div className="mb-4 flex items-center justify-between gap-2">
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-8 w-28" />
      </div>
      <div className="mb-3 flex items-center gap-2">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-8 w-24" />
        <Skeleton className="h-8 w-24" />
      </div>
      <div className="overflow-hidden rounded-md border bg-card">
        <div className="flex gap-6 border-b px-3 py-3">
          {COLUMN_WIDTHS.map((width, i) => (
            <Skeleton key={i} className={`h-3.5 ${width}`} />
          ))}
        </div>
        {range(0, ROW_COUNT).map((row) => (
          <div key={row} className="flex gap-6 border-b px-3 py-3 last:border-b-0">
            {COLUMN_WIDTHS.map((width, i) => (
              <Skeleton key={i} className={`h-3.5 ${width} opacity-70`} />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
