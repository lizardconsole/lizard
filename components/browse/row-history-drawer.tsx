"use client";

import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Button } from "@/components/button";
import { JsonView } from "@/components/browse/json-view";
import { dataApiUrl } from "./data-api";
import { request } from "@/lib/request";
import type { TableMeta } from "./use-table-meta";
import type { HistoryRow } from "@/lib/types";

export interface RowHistoryDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  meta: TableMeta;
  pk: Record<string, unknown>;
  onRestore: (data: Record<string, unknown>) => void;
}

export function RowHistoryDrawer({ open, onOpenChange, meta, pk, onRestore }: RowHistoryDrawerProps) {
  const { data: revisions, isLoading } = useQuery({
    queryKey: ["row-history", meta.connection, meta.schema, meta.table.name, pk],
    queryFn: () =>
      request<{ revisions: HistoryRow[] }>(
        dataApiUrl({
          connection: meta.connection,
          table: meta.table.name,
          schema: meta.schema,
          path: "history",
          params: { pk: JSON.stringify(pk) },
        }),
      ).then((r) => r.revisions),
    enabled: open,
  });
  const rows = revisions ?? [];

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex flex-col">
        <SheetHeader>
          <SheetTitle>Row history</SheetTitle>
          <SheetDescription>
            Past edits and deletes for this row — Restore loads a version into the form; click Save to apply it.
          </SheetDescription>
        </SheetHeader>
        <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin px-4 pb-4 space-y-3">
          {isLoading && (
            <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
              Loading…
            </p>
          )}
          {!isLoading && rows.length === 0 && (
            <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
              No history yet.
            </p>
          )}
          {rows.map((rev) => (
            <div key={rev.id} className="rounded-md border p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[12px]">
                  <span className="tag capitalize">{rev.action}</span>
                  <span style={{ color: "var(--muted-foreground)" }}>rev {rev.revision}</span>
                </div>
                <span className="text-[11px]" style={{ color: "var(--muted-foreground-faint)" }}>
                  {rev.createdAt}
                </span>
              </div>
              <div className="text-[11px]" style={{ color: "var(--muted-foreground-faint)" }}>
                {rev.actor}
              </div>
              {rev.data && (
                <details className="group text-[12px]">
                  <summary
                    className="flex items-center justify-between gap-2 cursor-pointer list-none"
                    style={{ color: "var(--muted-foreground)" }}
                  >
                    <span className="flex items-center gap-1">
                      <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" />
                      Data
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onRestore(rev.data!);
                        onOpenChange(false);
                      }}
                    >
                      Restore
                    </Button>
                  </summary>
                  <div className="mt-1">
                    <JsonView value={rev.data} />
                  </div>
                </details>
              )}
            </div>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}
