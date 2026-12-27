"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import type { ChartLinkTarget, ChartThresholds, ChartView, QueryResult } from "@/lib/types";
import { isPresent, toNumber } from "@/lib/utils";
import { sankeyData, type SankeyData } from "@/lib/charts/sankey";
import { ResultGrid } from "@/components/charts/result-grid";
import { Stat } from "@/components/charts/stat";
import { recordHref } from "@/components/browse/hooks";
import { useTheme, type ThemeName } from "@/components/theme";

const CROSS_FILTER_TYPES = new Set<ChartView["chartType"]>(["bar", "bar-stacked", "bar-horizontal", "pie", "donut", "combo", "funnel"]);

const TIME_BRUSH_TYPES = new Set<ChartView["chartType"]>(["line", "area", "area-stacked", "scatter"]);

interface DataUrlOptions {
  pixelRatio?: number;
  backgroundColor?: string;
}

export interface EchartsExportHandle {
  getDataURL(opts: DataUrlOptions): string;
  dispatchAction?(action: Record<string, unknown>): void;
}

interface ClickParams {
  name?: string;
}

const ReactECharts = dynamic(() => import("./echarts"), { ssr: false });

export const CHART_THEMES: Record<
  ThemeName,
  {
    palette: string[];
    textDim: string;
    gridLine: string;
    tooltipBg: string;
    tooltipBorder: string;
    tooltipText: string;
    surface: string;
  }
> = {
  dark: {
    palette: ["#3987e5", "#199e70", "#c98500", "#9085e9", "#e66767", "#d55181"],
    textDim: "#8b93a7",
    gridLine: "#232a3a",
    tooltipBg: "#171c28",
    tooltipBorder: "#2f3850",
    tooltipText: "#e6e9f0",
    surface: "#11151f",
  },
  light: {
    palette: ["#2a78d6", "#1baf7a", "#eda100", "#4a3aa7", "#e34948", "#e87ba4"],
    textDim: "#5b6474",
    gridLine: "#e3e6eb",
    tooltipBg: "#ffffff",
    tooltipBorder: "#ccd2db",
    tooltipText: "#1a1f2b",
    surface: "#ffffff",
  },
};

export type ChartTheme = (typeof CHART_THEMES)[ThemeName];

interface ChartSeries {
  name: string;
  data: (number | null)[];
}

export function formatNumber(v: unknown): string {
  const n = Number(v);
  if (v === null || v === undefined || isNaN(n)) return String(v ?? "∅");
  return Intl.NumberFormat("en", {
    notation: Math.abs(n) >= 10000 ? "compact" : "standard",
    maximumFractionDigits: 2,
  }).format(n);
}

function baseOption(t: ChartTheme) {
  return {
    backgroundColor: "transparent",
    color: t.palette,
    grid: { left: 8, right: 16, top: 28, bottom: 8, containLabel: true },
    tooltip: {
      trigger: "axis" as const,
      backgroundColor: t.tooltipBg,
      borderColor: t.tooltipBorder,
      textStyle: { color: t.tooltipText, fontSize: 12 },
      valueFormatter: (v: unknown) => formatNumber(v),
    },
    textStyle: { color: t.textDim, fontSize: 11 },
  };
}

function axisStyle(t: ChartTheme) {
  return {
    axisLine: { lineStyle: { color: t.gridLine } },
    axisTick: { show: false },
    axisLabel: { color: t.textDim, fontSize: 11 },
    splitLine: { lineStyle: { color: t.gridLine } },
  };
}

function buildPieOption(view: ChartView, result: QueryResult, t: ChartTheme, donut: boolean) {
  const x = view.xField ?? result.columns[0]?.name;
  const y = view.yFields[0] ?? result.columns[1]?.name;
  return {
    ...baseOption(t),
    tooltip: { ...baseOption(t).tooltip, trigger: "item" as const },
    legend: { bottom: 0, textStyle: { color: t.textDim, fontSize: 11 }, icon: "circle" },
    series: [
      {
        type: "pie",
        radius: donut ? ["58%", "80%"] : ["45%", "72%"],
        top: 0,
        bottom: 24,
        itemStyle: { borderColor: t.surface, borderWidth: 2 },
        label: { color: t.textDim, fontSize: 11 },
        data: result.rows.slice(0, 8).map((r) => ({ name: String(x ? r[x] : ""), value: Number(y ? r[y] : NaN) })),
      },
    ],
  };
}

function buildGaugeAxisColor(thresholds: ChartThresholds | undefined, max: number, t: ChartTheme): [number, string][] {
  const warn = thresholds?.warn ?? null;
  const crit = thresholds?.crit ?? null;
  if (warn === null && crit === null) return [[1, t.gridLine]];
  const highIsBad = thresholds?.highIsBad ?? true;
  const good = "var(--success)";
  const warnColor = "var(--warning)";
  const bad = "var(--destructive)";
  const colorsAsc = highIsBad ? [good, warnColor, bad] : [bad, warnColor, good];
  const points = [warn, crit].filter(isPresent).sort((a, b) => a - b);
  const segColors = points.length === 1 ? [colorsAsc[0], colorsAsc[2]] : colorsAsc;
  const boundaries = [...points.map((p) => Math.min(1, Math.max(0, p / max))), 1];
  const fallback = segColors.at(-1) ?? t.gridLine;
  return boundaries.map((b, i) => [b, segColors[i] ?? fallback]);
}

function buildGaugeOption(view: ChartView, result: QueryResult, t: ChartTheme) {
  const y = view.yFields[0] ?? result.columns[0]?.name;
  const v = Number(result.rows[0]?.[y ?? ""] ?? 0);
  const max = v >= 0 && v <= 100 ? 100 : Math.max(10, Math.ceil((v * 1.25) / 10) * 10);
  return {
    ...baseOption(t),
    series: [
      {
        type: "gauge",
        min: 0,
        max,
        progress: { show: true, width: 14 },
        axisLine: { lineStyle: { width: 14, color: buildGaugeAxisColor(view.thresholds, max, t) } },
        axisTick: { show: false },
        splitLine: { length: 10, lineStyle: { color: t.gridLine } },
        axisLabel: { color: t.textDim, fontSize: 10, distance: 14 },
        pointer: { show: false },
        anchor: { show: false },
        title: { show: false },
        detail: {
          valueAnimation: true,
          formatter: (val: number) => formatNumber(val),
          color: t.tooltipText,
          fontSize: 22,
          offsetCenter: [0, "0%"],
        },
        data: [{ value: v, name: y }],
      },
    ],
  };
}

function buildHeatmapOption(view: ChartView, result: QueryResult, t: ChartTheme) {
  const xField = view.xField ?? result.columns[0]?.name;
  const yField = view.seriesField ?? result.columns[1]?.name;
  const valueField = view.yFields[0] ?? result.columns[2]?.name ?? result.columns[1]?.name;
  const xCats = [...new Set(result.rows.map((r) => String(r[xField!])))].slice(0, 60);
  const yCats = [...new Set(result.rows.map((r) => String(r[yField!])))].slice(0, 30);
  const xIndex = new Map(xCats.map((v, i) => [v, i]));
  const yIndex = new Map(yCats.map((v, i) => [v, i]));
  const data: [number, number, number][] = [];
  let max = 0;
  for (const r of result.rows) {
    const xi = xIndex.get(String(r[xField!]));
    const yi = yIndex.get(String(r[yField!]));
    if (xi === undefined || yi === undefined) continue;
    const v = toNumber(r[valueField!]);
    if (Number.isNaN(v)) continue;
    data.push([xi, yi, v]);
    if (v > max) max = v;
  }
  return {
    ...baseOption(t),
    tooltip: { ...baseOption(t).tooltip, trigger: "item" as const },
    grid: { left: 8, right: 16, top: 16, bottom: 40, containLabel: true },
    xAxis: { type: "category" as const, data: xCats, ...axisStyle(t), splitArea: { show: true } },
    yAxis: { type: "category" as const, data: yCats, ...axisStyle(t), splitArea: { show: true } },
    visualMap: {
      min: 0,
      max: max || 1,
      calculable: true,
      orient: "horizontal" as const,
      left: "center",
      bottom: 0,
      textStyle: { color: t.textDim, fontSize: 10 },
      inRange: { color: [t.surface, t.palette[0]] },
    },
    series: [
      {
        type: "heatmap",
        data,
        label: { show: false },
        itemStyle: { borderColor: t.surface, borderWidth: 1 },
      },
    ],
  };
}

function buildFunnelOption(view: ChartView, result: QueryResult, t: ChartTheme) {
  const x = view.xField ?? result.columns[0]?.name;
  const y = view.yFields[0] ?? result.columns[1]?.name;
  return {
    ...baseOption(t),
    tooltip: { ...baseOption(t).tooltip, trigger: "item" as const },
    series: [
      {
        type: "funnel",
        sort: "none" as const,
        left: "10%",
        width: "80%",
        top: 8,
        bottom: 8,
        gap: 2,
        minSize: "8%",
        itemStyle: { borderColor: t.surface, borderWidth: 1 },
        label: { color: t.tooltipText, fontSize: 11, formatter: "{b}: {c}" },
        data: result.rows.slice(0, 20).map((r) => ({ name: String(x ? r[x] : ""), value: Number(y ? r[y] : NaN) })),
      },
    ],
  };
}

interface TreemapNode {
  name: string;
  value: number;
  children?: TreemapNode[];
}

function treemapData(view: ChartView, result: QueryResult): TreemapNode[] {
  const x = view.xField ?? result.columns[0]?.name ?? "";
  const y = view.yFields[0] ?? result.columns[1]?.name ?? "";
  const leaf = (r: Record<string, unknown>): TreemapNode => ({ name: String(r[x] ?? "∅"), value: Number(r[y]) || 0 });
  const parentField = view.seriesField;
  if (!parentField) return result.rows.map(leaf);
  const parents = new Map<string, TreemapNode[]>();
  for (const r of result.rows) {
    const parent = String(r[parentField] ?? "∅");
    const children = parents.get(parent) ?? [];
    children.push(leaf(r));
    parents.set(parent, children);
  }
  return [...parents].map(([name, children]) => ({ name, value: children.reduce((s, c) => s + c.value, 0), children }));
}

function buildTreemapOption(view: ChartView, result: QueryResult, t: ChartTheme) {
  return {
    ...baseOption(t),
    tooltip: { ...baseOption(t).tooltip, trigger: "item" as const },
    series: [
      {
        type: "treemap",
        top: 4,
        left: 4,
        right: 4,
        bottom: view.seriesField ? 28 : 4,
        roam: false,
        nodeClick: view.seriesField ? ("zoomToNode" as const) : (false as const),
        breadcrumb: {
          show: !!view.seriesField,
          itemStyle: { color: t.tooltipBg, borderColor: t.tooltipBorder },
          textStyle: { color: t.textDim },
        },
        label: { color: "#fff", fontSize: 11 },
        upperLabel: { show: !!view.seriesField, height: 18, color: "#fff", fontSize: 11 },
        itemStyle: { borderColor: t.surface, borderWidth: 1, gapWidth: 1 },
        levels: [{ itemStyle: { borderColor: t.surface, borderWidth: 2, gapWidth: 2 } }],
        data: treemapData(view, result),
      },
    ],
  };
}

function formatShare(value: number, total: number): string {
  if (total <= 0) return "0%";
  const percent = (value / total) * 100;
  if (percent > 0 && percent < 0.1) return "<0.1%";
  return `${percent.toFixed(percent < 10 ? 1 : 0)}%`;
}

const SANKEY_NAME_MAX_LENGTH = 28;

function shortName(name: string): string {
  if (name.length <= SANKEY_NAME_MAX_LENGTH) return name;
  return `${name.slice(0, SANKEY_NAME_MAX_LENGTH - 1).trimEnd()}…`;
}

interface SankeyTooltipData {
  heading: string;
  detail: string;
}

interface SankeyTooltipParams {
  data: SankeyTooltipData;
}

function sankeyTooltip({ data }: SankeyTooltipParams): HTMLElement {
  const root = document.createElement("div");
  const heading = document.createElement("div");
  const detail = document.createElement("div");
  heading.textContent = data.heading;
  detail.textContent = data.detail;
  detail.style.fontWeight = "600";
  root.append(heading, detail);
  return root;
}

export function buildSankeyOption({ nodes, links, total }: SankeyData, t: ChartTheme) {
  const valueByName = new Map(nodes.map((n) => [n.name, n.value]));
  return {
    ...baseOption(t),
    tooltip: { ...baseOption(t).tooltip, trigger: "item" as const, formatter: sankeyTooltip },
    series: [
      {
        type: "sankey",
        top: 8,
        bottom: 8,
        left: 8,
        right: 8,
        nodeWidth: 14,
        nodeGap: 10,
        emphasis: { focus: "adjacency" as const },
        label: {
          color: t.tooltipText,
          fontSize: 12,
          textBorderColor: t.surface,
          textBorderWidth: 2,
        },
        labelLayout: { hideOverlap: true },
        lineStyle: { color: "source" as const, opacity: 0.22, curveness: 0.5 },
        itemStyle: { borderWidth: 0 },
        color: t.palette,
        data: nodes.map(({ name, value, isSink }) => {
          const detail = `${formatNumber(value)} · ${formatShare(value, total)}`;
          return {
            name,
            heading: name,
            detail,
            label: { position: isSink ? ("left" as const) : ("right" as const), formatter: () => `${shortName(name)}  ${detail}` },
          };
        }),
        links: links.map(({ source, target, value }) => ({
          source,
          target,
          value,
          heading: `${source} → ${target}`,
          detail: `${formatNumber(value)} · ${formatShare(value, valueByName.get(source) ?? 0)} of ${source}`,
        })),
      },
    ],
  };
}

function buildSeriesData(view: ChartView, result: QueryResult) {
  const xField = view.xField;
  const rows = [...result.rows];
  const temporal = xField && rows.every((r) => !isNaN(Date.parse(String(r[xField] ?? ""))));
  if (xField && temporal) {
    rows.sort((a, b) => Date.parse(String(a[xField])) - Date.parse(String(b[xField])));
  }
  const xValues = xField ? [...new Set(rows.map((r) => String(r[xField]).slice(0, temporal ? 10 : 60)))] : [];

  const series: ChartSeries[] = [];
  if (view.seriesField && view.yFields.length === 1) {
    const y = view.yFields[0]!;
    const seriesField = view.seriesField;
    const groups = [...new Set(rows.map((r) => String(r[seriesField])))].slice(0, 6);
    for (const g of groups) {
      const byX = new Map(
        rows
          .filter((r) => String(r[seriesField]) === g)
          .map((r) => [String(xField ? r[xField] : "").slice(0, temporal ? 10 : 60), Number(r[y])]),
      );
      series.push({ name: g, data: xValues.map((x) => byX.get(x) ?? null) });
    }
  } else {
    for (const y of view.yFields) {
      const byX = new Map(rows.map((r) => [String(xField ? r[xField] : "").slice(0, temporal ? 10 : 60), Number(r[y])]));
      series.push({ name: y, data: xValues.map((x) => byX.get(x) ?? null) });
    }
  }
  return { xValues, series, temporal: !!temporal };
}

interface ChartRendererProps {
  view: ChartView;
  linkTo?: ChartLinkTarget | undefined;
  result: QueryResult;
  height?: number | string;
  onCrossFilter?(field: string, value: string): void;
  onTimeRangeSelect?(from: string, to: string): void;
  onReady?(instance: EchartsExportHandle): void;
}

export function ChartRenderer({ view, linkTo, result, height = "100%", onCrossFilter, onTimeRangeSelect, onReady }: ChartRendererProps) {
  const themeName = useTheme();
  const t = CHART_THEMES[themeName];
  const router = useRouter();

  const seriesData = useMemo(() => buildSeriesData(view, result), [view, result]);
  const sankey = useMemo(() => (view.chartType === "sankey" ? sankeyData(view, result) : null), [view, result]);
  const enableTimeBrush = TIME_BRUSH_TYPES.has(view.chartType) && seriesData.temporal && !!onTimeRangeSelect;

  const option = useMemo(() => {
    if (view.chartType === "stat") return null;
    if (view.chartType === "pie" || view.chartType === "donut") {
      return buildPieOption(view, result, t, view.chartType === "donut");
    }
    if (view.chartType === "gauge") return buildGaugeOption(view, result, t);
    if (view.chartType === "heatmap") return buildHeatmapOption(view, result, t);
    if (view.chartType === "funnel") return buildFunnelOption(view, result, t);
    if (view.chartType === "treemap") return buildTreemapOption(view, result, t);
    if (sankey) return buildSankeyOption(sankey, t);

    const { xValues, series } = seriesData;
    const multi = series.length > 1;
    const horizontal = view.chartType === "bar-horizontal";
    const categoryAxis = { type: "category" as const, data: xValues, ...axisStyle(t), splitLine: { show: false } };
    const valueAxis = {
      type: "value" as const,
      ...axisStyle(t),
      axisLine: { show: false },
      axisLabel: { ...axisStyle(t).axisLabel, formatter: (v: number) => formatNumber(v) },
    };
    const common = {
      ...baseOption(t),
      legend: multi ? { top: 0, left: 0, textStyle: { color: t.textDim, fontSize: 11 }, icon: "circle" } : undefined,
      xAxis: horizontal ? valueAxis : categoryAxis,
      yAxis: horizontal ? categoryAxis : valueAxis,
      ...(enableTimeBrush
        ? {
            brush: {
              xAxisIndex: 0 as const,
              brushType: "lineX" as const,
              throttleType: "debounce" as const,
              throttleDelay: 300,
              removeOnClick: true,
            },
            toolbox: { show: false },
          }
        : {}),
    };
    if (view.chartType === "bar" || view.chartType === "bar-stacked" || view.chartType === "bar-horizontal") {
      const stacked = view.chartType === "bar-stacked";
      return {
        ...common,
        series: series.map((s) => ({
          name: s.name,
          type: "bar",
          data: s.data,
          stack: stacked ? "total" : undefined,
          barMaxWidth: 28,
          itemStyle: { borderRadius: horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0] },
          barGap: "10%",
        })),
      };
    }
    if (view.chartType === "combo") {
      const dualAxis = series.length > 1;
      return {
        ...common,
        legend: { top: 0, left: 0, textStyle: { color: t.textDim, fontSize: 11 }, icon: "circle" },
        yAxis: dualAxis ? [valueAxis, { ...valueAxis, splitLine: { show: false } }] : valueAxis,
        series: series.map((s, i) =>
          i === 0
            ? { name: s.name, type: "bar", data: s.data, barMaxWidth: 28, itemStyle: { borderRadius: [4, 4, 0, 0] } }
            : {
                name: s.name,
                type: "line",
                data: s.data,
                yAxisIndex: 1,
                showSymbol: xValues.length <= 40,
                symbolSize: 6,
                lineStyle: { width: 2 },
              },
        ),
      };
    }
    if (view.chartType === "scatter") {
      return {
        ...common,
        series: series.map((s) => ({
          name: s.name,
          type: "scatter",
          data: s.data,
          symbolSize: 8,
        })),
      };
    }
    const stacked = view.chartType === "area-stacked";
    return {
      ...common,
      series: series.map((s) => ({
        name: s.name,
        type: "line",
        data: s.data,
        stack: stacked ? "total" : undefined,
        smooth: false,
        showSymbol: xValues.length <= 40,
        symbolSize: 6,
        lineStyle: { width: 2 },
        areaStyle: view.chartType === "area" || stacked ? { opacity: stacked ? 0.5 : 0.18 } : undefined,
      })),
    };
  }, [view, result, t, seriesData, sankey, enableTimeBrush]);

  const instRef = useRef<EchartsExportHandle | null>(null);

  useEffect(() => {
    if (enableTimeBrush) instRef.current?.dispatchAction?.({ type: "brush", areas: [] });
  }, [option, enableTimeBrush]);

  const isAxisChart = ["line", "area", "area-stacked", "bar", "bar-stacked", "bar-horizontal", "scatter", "combo"].includes(view.chartType);
  const emptyReason = isAxisChart && !view.xField ? "No X field selected" : result.rows.length === 0 ? "No data" : null;
  if (emptyReason) {
    return (
      <div
        className="flex items-center justify-center h-full text-[13px] text-muted-foreground"
        style={{ minHeight: typeof height === "number" ? height / 2 : undefined }}
      >
        {emptyReason}
      </div>
    );
  }

  if (view.chartType === "stat") {
    return <Stat view={view} result={result} height={height} format={formatNumber} />;
  }
  if (!option) {
    const onRowClick = linkTo
      ? (row: Record<string, unknown>) => {
          const link = linkTo!;
          router.push(
            recordHref({
              connection: link.connection,
              schema: link.schema ?? null,
              table: link.table,
              params: { pk: JSON.stringify({ [link.keyColumn]: row[link.keyField] }) },
            }),
          );
        }
      : undefined;
    return (
      <ResultGrid
        result={result}
        maxRows={50}
        {...(typeof height === "number" && { maxHeight: height - 24 })}
        {...(onRowClick && { onRowClick })}
      />
    );
  }

  const crossFilterField = !CROSS_FILTER_TYPES.has(view.chartType)
    ? null
    : view.chartType === "pie" || view.chartType === "donut" || view.chartType === "funnel"
      ? (view.xField ?? result.columns[0]?.name ?? null)
      : view.xField;

  const onEvents: Record<string, (params: never) => void> = {};
  if (onCrossFilter && crossFilterField) {
    onEvents.click = (params: ClickParams) => {
      if (params.name) onCrossFilter(crossFilterField, params.name);
    };
  }
  if (enableTimeBrush) {
    onEvents.brushEnd = (params: { areas?: { coordRange?: [number, number] }[] }) => {
      const range = params?.areas?.[0]?.coordRange;
      const xValues = seriesData.xValues;
      if (!range || xValues.length === 0) return;
      const lo = Math.max(0, Math.min(xValues.length - 1, Math.round(Math.min(range[0], range[1]))));
      const hi = Math.max(0, Math.min(xValues.length - 1, Math.round(Math.max(range[0], range[1]))));
      const from = xValues[lo];
      const to = xValues[hi];
      if (from !== undefined && to !== undefined && from !== to) onTimeRangeSelect!(from, to);
    };
  }

  const handleChartReady = (inst: EchartsExportHandle) => {
    instRef.current = inst;
    onReady?.(inst);
    if (enableTimeBrush) {
      inst.dispatchAction?.({
        type: "takeGlobalCursor",
        key: "brush",
        brushOption: { brushType: "lineX", brushMode: "single" },
      });
    }
  };

  const chart = (
    <ReactECharts
      key={themeName}
      option={option}
      style={{ height, width: "100%" }}
      notMerge
      onEvents={onEvents}
      onChartReady={handleChartReady}
    />
  );
  if (!sankey?.dropped) return chart;
  return (
    <div className="relative" style={{ height }}>
      {chart}
      <p className="absolute bottom-0 left-2 text-[11px] text-muted-foreground-faint">
        {sankey.dropped.toLocaleString()} {sankey.dropped === 1 ? "row" : "rows"} left out: self-loops or cycles can’t be drawn in a Sankey
      </p>
    </div>
  );
}
