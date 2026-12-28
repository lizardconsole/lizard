import type { DashboardVariable } from "@/lib/types";
import { isDateRange } from "@/lib/dashboard-variables";
import { DEFAULT_RANGE, toTimeRange, type DatetimeDefault, type TimeRange } from "@/lib/date";

function variableCurrentValue(v: DashboardVariable): unknown {
  if (isDateRange(v)) return { from: v.from, to: v.to };
  if (v.type === "multiselect") return v.values;
  return v.value;
}

function editedVariable(dv: DashboardVariable, live: DashboardVariable[]): DashboardVariable | null {
  const liveVar = live.find((v) => v.name === dv.name);
  if (!liveVar || JSON.stringify(variableCurrentValue(liveVar)) === JSON.stringify(variableCurrentValue(dv))) return null;
  return liveVar;
}

export function variablesChanged(saved: DashboardVariable[], live: DashboardVariable[]): boolean {
  return saved.some((dv) => editedVariable(dv, live) !== null);
}

export function variablesToPersist(saved: DashboardVariable[], live: DashboardVariable[]): DashboardVariable[] {
  return saved.map((dv) => editedVariable(dv, live) ?? dv);
}

export function detectDatetimeDefaultChange(
  datetime: DashboardVariable,
  storedDefault: DatetimeDefault | null | undefined,
): TimeRange | null {
  if (!isDateRange(datetime)) return null;
  const candidate = { from: datetime.from, to: datetime.to };
  const stored = toTimeRange(storedDefault ?? DEFAULT_RANGE);
  if (candidate.from === stored.from && candidate.to === stored.to) return null;
  return candidate;
}
