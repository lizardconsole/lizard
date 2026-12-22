"use client";

import dynamic from "next/dynamic";
import { Activity, ArrowDown, ArrowUp, CircleCheck, OctagonAlert, TriangleAlert, type LucideIcon } from "lucide-react";
import type { ChartThresholds, ChartView, QueryResult } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useTheme } from "@/components/theme";
import { CHART_THEMES } from "@/components/charts/chart-renderer";

const ReactECharts = dynamic(() => import("./echarts"), { ssr: false });

const FLAT_WAVE = [0.35, 0.55, 0.45, 0.3, 0.42, 0.62, 0.5, 0.36, 0.48];
type StatLevel = "ok" | "warn" | "crit";

interface StatLevelStyle {
  label: string;
  icon: LucideIcon;
  color: string;
}

const LEVELS: Record<StatLevel, StatLevelStyle> = {
  ok: { label: "Normal", icon: CircleCheck, color: "var(--success)" },
  warn: { label: "Warning", icon: TriangleAlert, color: "var(--warning)" },
  crit: { label: "Critical", icon: OctagonAlert, color: "var(--destructive)" },
};

function statLevel(value: number, thresholds: ChartThresholds | undefined): StatLevel | null {
  if (!thresholds || !Number.isFinite(value)) return null;
  const { warn, crit, highIsBad } = thresholds;
  if (warn === undefined && crit === undefined) return null;
  const breaches = (limit: number) => (highIsBad ? value >= limit : value <= limit);
  if (crit !== undefined && breaches(crit)) return "crit";
  if (warn !== undefined && breaches(warn)) return "warn";
  return "ok";
}

function breachedLimit(level: StatLevel, thresholds: ChartThresholds): number | undefined {
  if (level === "crit") return thresholds.crit;
  if (level === "warn") return thresholds.warn;
  return undefined;
}

function statField(view: ChartView, result: QueryResult): string {
  return view.yFields[0] ?? result.columns[0]?.name ?? "";
}

function currentLevel(view: ChartView, result: QueryResult): StatLevel | null {
  return statLevel(Number(result.rows.at(-1)?.[statField(view, result)]), view.thresholds);
}

function useStatColor(level: StatLevel | null): string {
  const accent = CHART_THEMES[useTheme()].palette[0] ?? "var(--primary)";
  return level ? LEVELS[level].color : accent;
}

interface StatPartProps {
  view: ChartView;
  result: QueryResult;
  format(value: unknown): string;
}

export function StatIcon({ view, result, format }: StatPartProps) {
  const level = currentLevel(view, result);
  const color = useStatColor(level);
  const style = level ? LEVELS[level] : null;
  const Icon = style?.icon ?? Activity;
  const limit = level && view.thresholds ? breachedLimit(level, view.thresholds) : undefined;
  const label = !style
    ? undefined
    : limit === undefined
      ? style.label
      : `${style.label}: ${view.thresholds?.highIsBad ? "≥" : "≤"} ${format(limit)}`;
  return (
    <span
      role={label ? "img" : undefined}
      aria-label={label}
      title={label}
      className="relative flex size-8 shrink-0 items-center justify-center rounded-full"
      style={{ color }}
    >
      <span className="absolute inset-0 rounded-full bg-current opacity-15" />
      <Icon className="relative size-4" />
    </span>
  );
}

interface StatProps extends StatPartProps {
  height: number | string | undefined;
}

export function Stat({ view, result, height, format }: StatProps) {
  const field = statField(view, result);
  const values = result.rows.map((r) => Number(r[field]));
  const raw = result.rows.at(-1)?.[field];
  const current = Number(raw);
  const first = values[0] ?? NaN;
  const hasDelta = values.length > 1 && Number.isFinite(first) && Number.isFinite(current);
  const delta = hasDelta ? current - first : null;
  const deltaPct = delta !== null && first !== 0 ? (delta / Math.abs(first)) * 100 : null;
  const highIsBad = view.thresholds?.highIsBad ?? false;
  const deltaGood = delta === null ? null : highIsBad ? delta <= 0 : delta >= 0;

  const level = currentLevel(view, result);
  const color = useStatColor(level);
  const ArrowIcon = delta !== null && delta < 0 ? ArrowDown : ArrowUp;

  const trend = values.length > 1 ? values : FLAT_WAVE;
  const areaOption = {
    grid: { left: 0, right: 0, top: 4, bottom: 0 },
    xAxis: { type: "category" as const, show: false, boundaryGap: false, data: trend.map((_, i) => i) },
    yAxis:
      values.length > 1 ? { type: "value" as const, show: false, scale: true } : { type: "value" as const, show: false, min: 0, max: 1 },
    series: [
      {
        type: "line",
        data: trend,
        showSymbol: false,
        smooth: true,
        silent: true,
        lineStyle: { width: 1.5, color, opacity: 0.45 },
        areaStyle: { color, opacity: 0.1 },
      },
    ],
  };

  return (
    <div
      className="relative flex h-full flex-col items-center justify-center gap-1 overflow-hidden px-3 pb-10 text-center"
      style={{ minHeight: typeof height === "number" ? height / 2 : undefined }}
    >
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3" aria-hidden>
        <ReactECharts option={areaOption} style={{ height: "100%", width: "100%" }} notMerge opts={{ renderer: "svg" }} />
      </div>
      <div className="relative text-4xl font-bold tracking-tight tabular-nums">{format(raw)}</div>
      {deltaPct !== null ? (
        <div
          className={cn(
            "relative inline-flex items-center gap-1 text-xs font-medium tabular-nums",
            deltaGood ? "text-success" : "text-destructive",
          )}
        >
          <ArrowIcon className="size-3" />
          {delta! >= 0 ? "+" : "−"}
          {Math.abs(deltaPct).toFixed(1)}%<span className="font-normal text-muted-foreground">vs first row</span>
        </div>
      ) : (
        <div className="relative text-xs text-muted-foreground">{field}</div>
      )}
    </div>
  );
}
