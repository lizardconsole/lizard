"use client";

import Link from "next/link";
import { z } from "zod";
import { ArrowLeft } from "lucide-react";
import { createQuerySchema } from "@/hooks/query-schema";
import { useExploreView } from "@/components/use-explore-views";
import { Skeleton } from "@/components/ui/skeleton";
import { SqlTab } from "./sql-tab";

const useViewParam = createQuerySchema({ view: z.string().default("") });

export function SqlPage() {
  const [{ view: viewId }] = useViewParam();
  const { data: view, error } = useExploreView(viewId || undefined);

  if (!viewId) return <SqlTab />;
  if (error)
    return (
      <p className="text-[13px]" style={{ color: "var(--destructive)" }}>
        {error.message}
      </p>
    );
  if (!view) return <Skeleton className="h-40 rounded-lg" />;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 text-[13px]">
        <Link href={`/views/${view.id}`} className="inline-flex items-center gap-1" style={{ color: "var(--muted-foreground)" }}>
          <ArrowLeft className="size-3.5" /> Back to view
        </Link>
        <span style={{ color: "var(--muted-foreground-faint)" }}>·</span>
        <span>
          Editing <strong>{view.name}</strong>
        </span>
      </div>
      <SqlTab key={view.id} savedView={view} />
    </div>
  );
}
