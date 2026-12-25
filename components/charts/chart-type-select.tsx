"use client";

import {
  LineChart,
  AreaChart,
  Layers,
  BarChart3,
  ChartBarStacked,
  BarChartHorizontal,
  ChartScatter,
  PieChart,
  Donut,
  Grid3x3,
  CircleGauge,
  Gauge,
  ChartNoAxesCombined,
  Funnel,
  LayoutPanelLeft,
  Waypoints,
  type LucideIcon,
} from "lucide-react";
import type { ChartType } from "@/lib/types";
import { CHART_TYPES } from "@/lib/types";
import { useTheme } from "@/components/theme";
import { Combobox, ComboboxInput, ComboboxContent, ComboboxList, ComboboxItem, ComboboxEmpty } from "@/components/ui/combobox";

const CHART_TYPE_ICONS: Record<ChartType, LucideIcon> = {
  line: LineChart,
  area: AreaChart,
  "area-stacked": Layers,
  bar: BarChart3,
  "bar-stacked": ChartBarStacked,
  "bar-horizontal": BarChartHorizontal,
  scatter: ChartScatter,
  pie: PieChart,
  donut: Donut,
  heatmap: Grid3x3,
  gauge: CircleGauge,
  stat: Gauge,
  combo: ChartNoAxesCombined,
  funnel: Funnel,
  treemap: LayoutPanelLeft,
  sankey: Waypoints,
};

const CHART_TYPE_COLORS: Record<ChartType, { dark: string; light: string }> = {
  line: { dark: "#3987e5", light: "#2a78d6" },
  area: { dark: "#199e70", light: "#1baf7a" },
  "area-stacked": { dark: "#14b8a6", light: "#128a9e" },
  bar: { dark: "#c98500", light: "#eda100" },
  "bar-stacked": { dark: "#e0793d", light: "#c2620a" },
  "bar-horizontal": { dark: "#d4b106", light: "#a8890a" },
  scatter: { dark: "#9085e9", light: "#4a3aa7" },
  pie: { dark: "#e66767", light: "#e34948" },
  donut: { dark: "#d55181", light: "#e87ba4" },
  heatmap: { dark: "#c44fd9", light: "#a730ba" },
  gauge: { dark: "#22b8cf", light: "#0e7490" },
  stat: { dark: "#64748b", light: "#475569" },
  combo: { dark: "#5b8def", light: "#3567c9" },
  funnel: { dark: "#f08c4a", light: "#d06a1f" },
  treemap: { dark: "#4fb38a", light: "#23855d" },
  sankey: { dark: "#7c8cf0", light: "#4c5fd5" },
};

const TYPES = Object.keys(CHART_TYPES) as ChartType[];

interface ChartTypeSelectProps {
  value: ChartType;
  onChange(type: ChartType): void;
  className?: string;
}

export function ChartTypeSelect({ value, onChange, className = "w-full" }: ChartTypeSelectProps) {
  const theme = useTheme();
  return (
    <Combobox<ChartType>
      items={TYPES}
      value={value}
      onValueChange={(t) => t && onChange(t)}
      itemToStringLabel={(t) => CHART_TYPES[t].label}
    >
      <ComboboxInput className={className} />
      <ComboboxContent>
        <ComboboxEmpty>No chart types found</ComboboxEmpty>
        <ComboboxList>
          {(type: ChartType) => {
            const Icon = CHART_TYPE_ICONS[type];
            return (
              <ComboboxItem key={type} value={type}>
                <Icon className="size-3.5 shrink-0" style={{ color: CHART_TYPE_COLORS[type][theme] }} />
                {CHART_TYPES[type].label}
              </ComboboxItem>
            );
          }}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
