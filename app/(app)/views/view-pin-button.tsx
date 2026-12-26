"use client";

import { Pin } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ExploreView } from "@/lib/types";
import { request } from "@/lib/request";
import { Button } from "@/components/ui/button";
import { useExploreViews } from "@/components/hooks";

interface ViewPinButtonProps {
  view: ExploreView;
  variant?: "secondary" | "ghost";
  size?: "sm" | "icon-xs";
}

export function ViewPinButton({ view, variant = "ghost", size = "icon-xs" }: ViewPinButtonProps) {
  const qc = useQueryClient();
  const { mutate, isPending } = useMutation({
    mutationFn: (pinned: boolean) => request.patch(`/api/explore/views/${view.id}/pin`, { pinned }),
    onMutate: (pinned) => {
      qc.setQueriesData<ExploreView[]>({ queryKey: useExploreViews.key() }, (old) =>
        old?.map((v) => (v.id === view.id ? { ...v, pinned } : v)),
      );
      qc.setQueryData<ExploreView>(useExploreViews.itemKey(view.id), (old) => (old ? { ...old, pinned } : old));
    },
    onSettled: () => useExploreViews.invalidate(qc),
  });

  const label = view.pinned ? `Unpin "${view.name}" from sidebar` : `Pin "${view.name}" to sidebar`;
  return (
    <Button variant={variant} size={size} aria-label={label} title={label} disabled={isPending} onClick={() => mutate(!view.pinned)}>
      <Pin
        className={view.pinned ? "size-3.5 fill-current" : "size-3.5"}
        style={{ color: view.pinned ? "var(--primary)" : "var(--muted-foreground)" }}
      />
    </Button>
  );
}
