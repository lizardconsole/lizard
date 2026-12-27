"use client";

import * as echarts from "echarts/core";
import {
  BarChart,
  LineChart,
  PieChart,
  ScatterChart,
  GaugeChart,
  HeatmapChart,
  FunnelChart,
  TreemapChart,
  SankeyChart,
} from "echarts/charts";
import { GridComponent, TooltipComponent, LegendComponent, VisualMapComponent, BrushComponent, ToolboxComponent } from "echarts/components";
import { LabelLayout } from "echarts/features";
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
  FunnelChart,
  TreemapChart,
  SankeyChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  VisualMapComponent,
  BrushComponent,
  ToolboxComponent,
  LabelLayout,
  CanvasRenderer,
  SVGRenderer,
]);

export default function EChart(props: Omit<EChartsReactProps, "echarts">) {
  return <ReactEChartsCore {...props} echarts={echarts} />;
}
