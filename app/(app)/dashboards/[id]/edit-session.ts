import type { DashboardVariable } from "@/lib/types";
import { DEFAULT_RANGE, toTimeRange, type DatetimeDefault, type TimeRange } from "@/lib/date-presets";

function variableCurrentValue(v: DashboardVariable): unknown {
  if (v.type === "daterange") return { from: v.from, to: v.to, includeTime: v.includeTime };
  if (v.type === "multiselect") return v.values;
  return v.value;
}

function editedVariable(dv: DashboardVariable, live: DashboardVariable[], autofilled: ReadonlySet<string>): DashboardVariable | null {
  if (autofilled.has(dv.name)) return null;
  const liveVar = live.find((v) => v.name === dv.name);
  if (!liveVar || JSON.stringify(variableCurrentValue(liveVar)) === JSON.stringify(variableCurrentValue(dv))) return null;
  return liveVar;
}

export function variablesChanged(saved: DashboardVariable[], live: DashboardVariable[], autofilled: ReadonlySet<string>): boolean {
  return saved.some((dv) => editedVariable(dv, live, autofilled) !== null);
}

export function variablesToPersist(
  saved: DashboardVariable[],
  live: DashboardVariable[],
  autofilled: ReadonlySet<string>,
): DashboardVariable[] {
  return saved.map((dv) => editedVariable(dv, live, autofilled) ?? dv);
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
