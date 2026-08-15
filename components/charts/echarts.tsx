"use client";

// The ECharts build Lizard actually uses.
//
// `echarts-for-react`'s default entry imports the full ECharts bundle — every
// chart type, every component, both renderers, the whole coordinate-system
// zoo (geo/map, radar, parallel, sankey, graph, calendar…). Lizard draws six
// series types and uses five components. Importing echarts/core and calling
// `use()` with exactly that set is the supported way to opt out of the rest:
// measured, it takes the chart chunk from 369KB to 232KB gzipped. It is the
// single largest chunk in the app either way, so the difference shows up
// directly on first paint of any dashboard.
//
// Keep this list in sync with components/charts/chart-renderer.tsx: an
// unregistered piece does not fail the build or throw — ECharts just silently
// draws nothing where that series or component should be. That is the whole
// hazard of this optimization, so every entry below names its caller.
import * as echarts from "echarts/core";
import {
  BarChart, // bar, bar-stacked, bar-horizontal
  LineChart, // line, area, area-stacked (area is a LineChart areaStyle)
  PieChart, // pie, donut
  ScatterChart, // scatter
  GaugeChart, // gauge (single-value panels)
  HeatmapChart, // heatmap
} from "echarts/charts";
import {
  GridComponent, // every cartesian chart's plot area
  TooltipComponent, // baseOption's shared tooltip
  LegendComponent, // multi-series axis charts and pie
  VisualMapComponent, // heatmap's color scale
  BrushComponent, // drag-to-select time range on line/area/scatter
} from "echarts/components";
// Both renderers are registered on purpose: the main chart uses the default
// canvas path, and the sparkline passes opts={{ renderer: "svg" }} (a 32px
// strip is cheaper and sharper as SVG).
import { CanvasRenderer, SVGRenderer } from "echarts/renderers";
import ReactEChartsCore from "echarts-for-react/lib/core";
import type { EChartsReactProps } from "echarts-for-react/lib/types";

echarts.use([
  BarChart,
  LineChart,
  PieChart,
  ScatterChart,
  GaugeChart,
  HeatmapChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  VisualMapComponent,
  BrushComponent,
  CanvasRenderer,
  SVGRenderer,
]);

// `echarts` is supplied here rather than at each call site so there is exactly
// one registration, and no way to render a chart against the full bundle by
// forgetting the prop.
export default function EChart(props: Omit<EChartsReactProps, "echarts">) {
  return <ReactEChartsCore {...props} echarts={echarts} />;
}
