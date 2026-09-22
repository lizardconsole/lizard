"use client";

import { memo } from "react";
import type { BlockSpec, ChartLinkTarget, QueryResult } from "@/lib/types";
import { ResultGrid } from "@/components/charts/result-grid";
import { ChartRenderer, type EchartsExportHandle } from "@/components/charts/chart-renderer";
import { GalleryResultView, KanbanResultView, RecordResultView } from "@/components/charts/result-card-views";
import { recordHref } from "@/components/browse/use-schema-param";
import { useRouter } from "next/navigation";

const GRID_FOOTER_PX = 24;

export interface BlockRendererProps {
  spec: BlockSpec;
  result: QueryResult;
  height?: number | string;
  onCrossFilter?: (field: string, value: string) => void;
  onTimeRangeSelect?: ((from: string, to: string) => void) | undefined;
  onReady?: (instance: EchartsExportHandle) => void;
  hideTableFooter?: boolean;
}

function useRowLink(linkTo: ChartLinkTarget | undefined) {
  const router = useRouter();
  if (!linkTo) return undefined;
  return (row: Record<string, unknown>) => {
    router.push(
      recordHref({
        connection: linkTo.connection,
        schema: linkTo.schema ?? undefined,
        table: linkTo.table,
        params: { pk: JSON.stringify({ [linkTo.keyColumn]: row[linkTo.keyField] }) },
      }),
    );
  };
}

export const BlockRenderer = memo(function BlockRenderer({
  spec,
  result,
  height = "100%",
  onCrossFilter,
  onTimeRangeSelect,
  onReady,
  hideTableFooter,
}: BlockRendererProps) {
  const chartHeight = height;
  const rowLink = useRowLink(spec.linkTo);
  const rowClick = rowLink ? { onRowClick: rowLink } : {};
  const chartHandlers = {
    ...(onCrossFilter && { onCrossFilter }),
    ...(onTimeRangeSelect && { onTimeRangeSelect }),
    ...(onReady && { onReady }),
  };

  switch (spec.view.kind) {
    case "table": {
      const columns = spec.view.columns;
      const shown = columns ? { ...result, columns: result.columns.filter((c) => columns.includes(c.name)) } : result;
      return (
        <ResultGrid
          result={shown}
          maxRows={50}
          {...(typeof height === "number" && { maxHeight: height - GRID_FOOTER_PX })}
          {...rowClick}
          showFooter={!hideTableFooter}
        />
      );
    }
    case "kanban":
      return (
        <KanbanResultView
          result={result}
          height={height}
          groupBy={spec.view.groupBy}
          titleField={spec.view.titleField}
          keyField={spec.view.keyField}
          {...rowClick}
        />
      );
    case "gallery":
      return (
        <GalleryResultView
          result={result}
          height={height}
          titleField={spec.view.titleField}
          imageField={spec.view.imageField}
          fields={spec.view.fields}
          {...rowClick}
        />
      );
    case "record":
      return (
        <RecordResultView
          result={result}
          height={height}
          titleField={spec.view.titleField}
          subtitleField={spec.view.subtitleField}
          imageField={spec.view.imageField}
        />
      );
    case "chart":
      return (
        <ChartRenderer view={spec.view} linkTo={spec.linkTo} result={result} height={chartHeight} {...chartHandlers} />
      );
  }
});
