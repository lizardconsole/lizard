"use client";

// Renders one block's result according to its BlockView — the single place
// that knows which view kind maps to which component.
//
// This exists because "table" used to be a ChartType, which meant every
// consumer special-cased it: chart-renderer bailed out before building an
// ECharts option, spec-controls hid the axis pickers, suggest.ts emitted it as
// a pseudo-suggestion. Now the union says a table isn't a chart, and the
// switch lives here once. Adding kanban/gallery is a new `case` plus a
// component — the compiler points at this switch and nowhere else.
import { memo } from "react";
import type { BlockSpec, ChartLinkTarget, QueryResult } from "@/lib/types";
import { ResultGrid } from "@/components/charts/result-grid";
import { ChartRenderer, type EchartsExportHandle } from "@/components/charts/chart-renderer";
import { GalleryResultView, KanbanResultView, RecordResultView } from "@/components/charts/result-card-views";
import { recordHref } from "@/components/browse/use-schema-param";
import { useRouter } from "next/navigation";

// ~24px of footer (row count / duration) renders below the grid's scroll
// region — reserved so the whole thing stays inside a fixed-height panel.
const GRID_FOOTER_PX = 24;

export interface BlockRendererProps {
  spec: BlockSpec;
  result: QueryResult;
  height?: number | string;
  // Bubbled up from a chart click, when the clicked category names a
  // dashboard variable. The page owns variable state; this just reports it.
  onCrossFilter?: (field: string, value: string) => void;
  onTimeRangeSelect?: (from: string, to: string) => void;
  onReady?: (instance: EchartsExportHandle) => void;
  // Table view only: suppress ResultGrid's own row-count/duration footer,
  // for a caller that renders its own status line elsewhere instead (so
  // every view kind gets it in the same place, not just table).
  hideTableFooter?: boolean;
}

/** Row-click navigation to a real record, when the block declares a linkTo. */
function useRowLink(linkTo: ChartLinkTarget | null) {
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
  // Omitted means "fill the container" — a grid panel knows its pixel height
  // from panel.h, a solo page doesn't and doesn't need to: its box already has
  // one in CSS. Only ECharts insists on a number.
  const chartHeight = height;
  const onRowClick = useRowLink(spec.linkTo);

  switch (spec.view.kind) {
    case "table": {
      const columns = spec.view.columns;
      const shown = columns ? { ...result, columns: result.columns.filter((c) => columns.includes(c.name)) } : result;
      return (
        <ResultGrid
          result={shown}
          maxRows={50}
          maxHeight={typeof height === "number" ? height - GRID_FOOTER_PX : undefined}
          onRowClick={onRowClick}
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
          onRowClick={onRowClick}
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
          onRowClick={onRowClick}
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
        <ChartRenderer
          view={spec.view}
          linkTo={spec.linkTo}
          result={result}
          height={chartHeight}
          onCrossFilter={onCrossFilter}
          onTimeRangeSelect={onTimeRangeSelect}
          onReady={onReady}
        />
      );
  }
});
