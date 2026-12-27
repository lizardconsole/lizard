import type { Dashboard, DashboardUserState, DashboardVariable, DashboardView, Panel, PanelView, VariableView } from "@/lib/types";
import { utcToIso } from "@/lib/timezone";
import { DATETIME_VARIABLE_NAME, referencedVariableNames, variableDependencies } from "@/lib/dashboard-variables";

function panelView(panel: Panel, known: ReadonlySet<string>): PanelView {
  const { query, view, linkTo } = panel.spec;
  return {
    id: panel.id,
    title: panel.title,
    x: panel.x,
    y: panel.y,
    w: panel.w,
    h: panel.h,
    spec: { view, linkTo },
    dependsOn: referencedVariableNames(query.sql).filter((name) => known.has(name)),
  };
}

function variableView(v: DashboardVariable, known: ReadonlySet<string>): VariableView {
  const { name, label } = v;
  const dependsOn = variableDependencies(v).filter((parent) => parent !== name && known.has(parent));
  if (v.type === "autocomplete") return { name, label, type: v.type, value: v.value, dependsOn };
  if (v.type !== "select" && v.type !== "multiselect") return v;
  const view: VariableView =
    v.type === "multiselect"
      ? { name, label, type: v.type, values: v.values, dependsOn }
      : { name, label, type: v.type, value: v.value, dependsOn };
  if (v.source.kind === "static") view.options = v.source.options;
  return view;
}

type DashboardViewState = DashboardUserState & Pick<DashboardView, "lockedPanelIds">;

export function toDashboardView(dash: Dashboard, state: DashboardViewState): DashboardView {
  const known = new Set([...dash.variables.map((v) => v.name), DATETIME_VARIABLE_NAME]);
  return {
    id: dash.id,
    name: dash.name,
    refreshSeconds: dash.refreshSeconds,
    createdAt: utcToIso(dash.createdAt),
    options: dash.options,
    shared: dash.shared,
    teams: dash.teams,
    tags: dash.tags,
    ...state,
    panels: dash.panels.map((panel) => panelView(panel, known)),
    variables: dash.variables.map((v) => variableView(v, known)),
  };
}
