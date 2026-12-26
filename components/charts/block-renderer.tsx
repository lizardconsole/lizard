"use client";

import { memo } from "react";
import type { BlockSpec, QueryResult } from "@/lib/types";
import { ResultGrid } from "@/components/charts/result-grid";
import { pivotResult } from "@/lib/charts/pivot";
import { ChartRenderer, type EchartsExportHandle } from "@/components/charts/chart-renderer";
import { GalleryResultView, KanbanResultView, RecordResultView } from "@/components/charts/result-card-views";
import { DocumentResultView } from "@/components/charts/document-result-view";
import { FlowResultView } from "@/components/views/flow";
import { HTMLResultView } from "@/components/views/html";
import { recordHref, useResultRowClick } from "@/components/browse/hooks";
import { useRouter } from "next/navigation";

const GRID_FOOTER_PX = 24;

export interface BlockRendererProps {
  spec: BlockSpec;
  connections: string[];
  result: QueryResult;
  height?: number | string;
  onCrossFilter?(field: string, value: string): void;
  onTimeRangeSelect?: ((from: string, to: string) => void) | undefined;
  onReady?(instance: EchartsExportHandle): void;
  hideTableFooter?: boolean;
}

function useRowLink(spec: BlockSpec, connections: string[], result: QueryResult) {
  const router = useRouter();
  const linkTo = spec.linkTo;
  const autoConnection = !linkTo && spec.query.target === "single" && connections.length === 1 ? connections[0] : undefined;
  const autoRowClick = useResultRowClick(autoConnection, result);

  if (!linkTo) return autoRowClick;
  return (row: Record<string, unknown>) => {
    router.push(
      recordHref({
        connection: linkTo.connection,
        schema: linkTo.schema ?? null,
        table: linkTo.table,
        params: { pk: JSON.stringify({ [linkTo.keyColumn]: row[linkTo.keyField] }) },
      }),
    );
  };
}

export const BlockRenderer = memo(function BlockRenderer({
  spec,
  connections,
  result,
  height = "100%",
  onCrossFilter,
  onTimeRangeSelect,
  onReady,
  hideTableFooter,
}: BlockRendererProps) {
  const chartHeight = height;
  const rowLink = useRowLink(spec, connections, result);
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
    case "document":
      return <DocumentResultView result={result} height={height} />;
    case "flow": {
      const flowClick = onCrossFilter ? { onNodeClick: onCrossFilter } : {};
      return <FlowResultView view={spec.view} result={result} height={height} {...flowClick} />;
    }
    case "html":
      return <HTMLResultView field={spec.view.field} result={result} height={height} />;
    case "pivot":
      return (
        <ResultGrid
          result={pivotResult(result, spec.view)}
          maxRows={200}
          {...(typeof height === "number" && { maxHeight: height - GRID_FOOTER_PX })}
          showFooter={!hideTableFooter}
        />
      );
    case "chart":
      return <ChartRenderer view={spec.view} linkTo={spec.linkTo} result={result} height={chartHeight} {...chartHandlers} />;
  }
});
