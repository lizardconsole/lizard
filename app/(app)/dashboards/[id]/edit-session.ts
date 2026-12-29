import type { Layout } from "react-grid-layout";
import type { DashboardRow, DashboardVariable, Panel } from "@/lib/types";
import type { PanelPosition } from "@/lib/dashboard-layout";
import { rowLayoutId, type GridState } from "@/lib/dashboard-rows";
import { isDateRange } from "@/lib/dashboard-variables";
import { isEqual } from "@/lib/is-equal";
import { DEFAULT_RANGE, toTimeRange, type DatetimeDefault, type TimeRange } from "@/lib/date";

export function nextPanelPosition({ rows, panels }: GridState): PanelPosition {
  const panelBottom = panels.reduce((m, p) => Math.max(m, p.y + p.h), 0);
  const rowBottom = rows.reduce((m, r) => Math.max(m, r.y + 1), 0);
  return { x: 0, y: Math.max(panelBottom, rowBottom), w: 6, h: 8 };
}

export function movePanels(panels: Panel[], layout: Layout): Panel[] {
  const byId = new Map(layout.map((l) => [l.i, l]));
  let moved = false;
  const next = panels.map((p) => {
    const l = byId.get(p.id);
    if (!l || (p.x === l.x && p.y === l.y && p.w === l.w && p.h === l.h)) return p;
    moved = true;
    return { ...p, x: l.x, y: l.y, w: l.w, h: l.h };
  });
  return moved ? next : panels;
}

export function moveRows(rows: DashboardRow[], layout: Layout): DashboardRow[] {
  const byId = new Map(layout.map((l) => [l.i, l]));
  let moved = false;
  const next = rows.map((r) => {
    const l = byId.get(rowLayoutId(r.id));
    if (!l || r.y === l.y) return r;
    moved = true;
    return { ...r, y: l.y };
  });
  return moved ? next : rows;
}

function variableCurrentValue(v: DashboardVariable): unknown {
  if (isDateRange(v)) return { from: v.from, to: v.to };
  if (v.type === "multiselect") return v.values;
  return v.value;
}

function editedVariable(dv: DashboardVariable, live: DashboardVariable[]): DashboardVariable | null {
  const liveVar = live.find((v) => v.name === dv.name);
  if (!liveVar || isEqual(variableCurrentValue(liveVar), variableCurrentValue(dv))) return null;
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
