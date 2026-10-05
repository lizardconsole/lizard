"use client";

import type { ChildrenProps } from "@/lib/types";
import { useState } from "react";
import { request } from "@/lib/request";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { Eye } from "lucide-react";
import { PreviewCard, PreviewCardTrigger, PreviewCardPortal, PreviewCardPositioner, PreviewCardPopup } from "@/components/ui/preview-card";
import { Button } from "@/components/ui/button";
import { useTableMeta, formatCell } from "./use-table-meta";
import { dataApiUrl } from "./data-api";
import { recordHref } from "./use-schema-param";
import { effectiveKey } from "@/lib/introspect/heuristics";
import { PreviewSkeleton } from "./preview-skeleton";

export interface ReferenceTarget {
  connection: string;
  schema: string | undefined;
  table: string;
  column: string;
}

const PREVIEW_FIELD_LIMIT = 5;

interface ReferenceHoverPreviewProps extends ChildrenProps {
  target: ReferenceTarget;
  value: unknown;
}

interface RowsResponse {
  rows?: Record<string, unknown>[];
}

export function ReferenceHoverPreview({ target, value, children }: ReferenceHoverPreviewProps) {
  const [open, setOpen] = useState(false);
  const { meta } = useTableMeta(target.connection, target.schema, target.table);

  const { data, isLoading } = useQuery<Record<string, unknown> | null>({
    queryKey: ["ref-preview", target.connection, target.schema, target.table, target.column, String(value)],
    queryFn: async ({ signal }) => {
      const body = await request<RowsResponse>(
        dataApiUrl({
          connection: target.connection,
          table: target.table,
          schema: target.schema,
          params: {
            page: "0",
            pageSize: "1",
            filters: JSON.stringify([{ column: target.column, op: "eq", value: String(value) }]),
          },
        }),
        { signal },
      ).catch(() => null);
      return body?.rows?.[0] ?? null;
    },
    enabled: open && !!meta,
    staleTime: 30_000,
  });

  const previewCols = (meta?.columns ?? [])
    .filter((c) => !c.hidden && !c.hiddenInGrid && !c.redacted && c.col.name !== meta?.displayColumn)
    .slice(0, PREVIEW_FIELD_LIMIT);

  const rowKey = meta ? effectiveKey(meta.table) : [];
  const viewHref =
    data && rowKey.length > 0
      ? recordHref({
          connection: target.connection,
          schema: target.schema,
          table: target.table,
          params: { pk: JSON.stringify(Object.fromEntries(rowKey.map((k) => [k, data[k]]))) },
        })
      : null;

  return (
    <PreviewCard open={open} onOpenChange={setOpen}>
      <PreviewCardTrigger render={<span className="inline" />}>{children}</PreviewCardTrigger>
      <PreviewCardPortal>
        <PreviewCardPositioner>
          <PreviewCardPopup>
            {isLoading ? (
              <PreviewSkeleton rows={PREVIEW_FIELD_LIMIT} />
            ) : !data ? (
              <p className="text-[12px] text-muted-foreground">Row not found.</p>
            ) : (
              <div className="space-y-1">
                <div className="mb-1.5 flex min-w-0 items-center justify-between gap-1.5">
                  <span className="truncate text-[13px] font-semibold">
                    {meta?.displayColumn ? String(data[meta.displayColumn] ?? "—") : String(value)}
                  </span>
                  {viewHref && (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      className="shrink-0"
                      title="View row"
                      nativeButton={false}
                      render={<Link href={viewHref} onClick={() => setOpen(false)} />}
                    >
                      <Eye />
                    </Button>
                  )}
                </div>
                {previewCols.map((cm) => {
                  const v = data[cm.col.name];
                  if (v == null) return null;
                  const f = formatCell(v, cm.widget, cm.optionLabels);
                  return (
                    <div key={cm.col.name} className="flex min-w-0 gap-2 text-[12px]">
                      <span className="shrink-0 text-muted-foreground">{cm.label}</span>
                      <span className="truncate">{f.icon ?? f.text}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </PreviewCardPopup>
        </PreviewCardPositioner>
      </PreviewCardPortal>
    </PreviewCard>
  );
}
