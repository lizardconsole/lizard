import type { DashboardVariable } from "@/lib/types";
import { DEFAULT_RANGE, toTimeRange, type DatetimeDefault, type TimeRange } from "@/lib/date-presets";

function variableCurrentValue(v: DashboardVariable): unknown {
  if (v.type === "daterange") return { from: v.from, to: v.to, includeTime: v.includeTime };
  if (v.type === "select") return { value: v.value, values: v.values };
  return v.value;
}

function withEmptyValueAllowed(v: DashboardVariable): DashboardVariable {
  const emptiedSingleValue =
    (v.type === "select" && !v.multi && v.value === "") || (v.type === "autocomplete" && v.value === "");
  return emptiedSingleValue && !v.allowEmpty ? { ...v, allowEmpty: true } : v;
}

export function variablesChanged(saved: DashboardVariable[], live: DashboardVariable[]): boolean {
  return saved.some((dv) => {
    const liveVar = live.find((v) => v.name === dv.name);
    return (
      liveVar !== undefined &&
      JSON.stringify(variableCurrentValue(liveVar)) !== JSON.stringify(variableCurrentValue(dv))
    );
  });
}

export function variablesToPersist(saved: DashboardVariable[], live: DashboardVariable[]): DashboardVariable[] {
  return saved.map((dv) => {
    const liveVar = live.find((v) => v.name === dv.name);
    return liveVar ? withEmptyValueAllowed(liveVar) : dv;
  });
}

export function detectDatetimeDefaultChange(
  datetime: DashboardVariable,
  storedDefault: DatetimeDefault | null | undefined,
): TimeRange | null {
  if (datetime.type !== "daterange") return null;
  const candidate = { from: datetime.from, to: datetime.to };
  const stored = toTimeRange(storedDefault ?? DEFAULT_RANGE);
  if (candidate.from === stored.from && candidate.to === stored.to) return null;
  return candidate;
}
