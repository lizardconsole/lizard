"use client";

import { useId } from "react";
import dynamic from "next/dynamic";
import { Activity, ArrowDown, ArrowUp, CircleCheck, OctagonAlert, TriangleAlert, type LucideIcon } from "lucide-react";
import type { ChartThresholds, ChartView, QueryResult } from "@/lib/types";
import { cn, toNumber } from "@/lib/utils";
import { useTheme } from "@/components/theme";
import { CHART_THEMES } from "@/components/charts/chart-renderer";

const ReactECharts = dynamic(() => import("./echarts"), { ssr: false });

const WAVE_POINTS = 10;

function randomWave(seed: string): number[] {
  let state = [...seed].reduce((h, ch) => Math.imul(h ^ ch.charCodeAt(0), 16777619), 2166136261);
  return Array.from({ length: WAVE_POINTS }, (_, i) => {
    state = Math.imul(state ^ (state >>> 15), 2246822507) + 0x6d2b79f5;
    const jitter = ((state >>> 0) % 1000) / 1000;
    return i % 2 === 0 ? 0.1 + jitter * 0.35 : 0.45 + jitter * 0.45;
  });
}

function waveOption(values: number[], seed: string, color: string) {
  const hasTrend = values.length > 1;
  const trend = hasTrend ? values : randomWave(seed);
  return {
    grid: { left: 0, right: 0, top: 4, bottom: 0 },
    xAxis: { type: "category" as const, show: false, boundaryGap: false, data: trend.map((_, i) => i) },
    yAxis: hasTrend ? { type: "value" as const, show: false, scale: true } : { type: "value" as const, show: false, min: 0, max: 1 },
    series: [
      {
        type: "line",
        data: trend,
        showSymbol: false,
        smooth: 0.15,
        silent: true,
        lineStyle: { width: 1.5, color, opacity: 0.45 },
        areaStyle: { color, opacity: 0.1 },
      },
    ],
  };
}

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
  return statLevel(toNumber(result.rows.at(-1)?.[statField(view, result)]), view.thresholds);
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
      className="relative hidden size-8 shrink-0 items-center justify-center rounded-full @[12rem]:flex"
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
  const values = result.rows.map((r) => toNumber(r[field]));
  const raw = result.rows.at(-1)?.[field];
  const current = toNumber(raw);
  const first = values[0] ?? NaN;
  const hasDelta = values.length > 1 && Number.isFinite(first) && Number.isFinite(current);
  const delta = hasDelta ? current - first : null;
  const deltaPct = delta !== null && first !== 0 ? (delta / Math.abs(first)) * 100 : null;
  const highIsBad = view.thresholds?.highIsBad ?? false;
  const deltaGood = delta === null ? null : highIsBad ? delta <= 0 : delta >= 0;

  const level = currentLevel(view, result);
  const color = useStatColor(level);
  const waveSeed = `${field}${useId()}`;
  const ArrowIcon = delta !== null && delta < 0 ? ArrowDown : ArrowUp;

  return (
    <div className="@container-size relative overflow-hidden" style={{ height }}>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[min(3.5rem,35cqh)]" aria-hidden>
        <ReactECharts
          option={waveOption(values, waveSeed, color)}
          style={{ height: "100%", width: "100%" }}
          notMerge
          opts={{ renderer: "svg" }}
        />
      </div>
      <div className="relative flex h-full flex-col items-center justify-[safe_center] gap-1 px-3 pb-[min(3.5rem,35cqh)] text-center">
        <div className="text-[clamp(1rem,30cqh,2.25rem)] leading-tight font-bold tracking-tight tabular-nums">{format(raw)}</div>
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
    </div>
  );
}
