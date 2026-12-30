import type { z } from "zod";
import type { AbortOptions, Dashboard, DashboardVariable, Panel, QueryDialect, QuerySpec } from "@/lib/types";
import type { User } from "@/lib/auth/store";
import type { DashboardPatch } from "@/lib/schemas/dashboard";
import { PAGE_MAX_SIZE } from "@/config";
import { abort } from "@/lib/handler";
import { actorOf } from "@/lib/auth/actor";
import { permission } from "@/lib/auth/permission";
import { lockedPanelIds } from "@/lib/auth/session";
import { runGuardedQuery } from "@/lib/execute";
import { connectionNamesById, getDashboard, listDashboardsFor, type PanelChange } from "@/lib/metadata/dashboard";
import { listConnectionOptions } from "@/lib/metadata/connection";
import { getConnections } from "@/lib/metadata/store";
import { toDashboardView } from "@/lib/dashboard-view";
import {
  defaultDatetimeVariable,
  MissingVariablesError,
  substituteVariables,
  variableConnections,
  withVariableConnections,
  withVariableValues,
} from "@/lib/dashboard-variables";
import { dialectForEngines, targetForEngines } from "@/lib/query-target";
import { DEFAULT_DASHBOARD_SORT, dashboardVisibility } from "@/lib/types";
import { v7 } from "@/lib/uuid";
import { createDashboard, editDashboard, savePanels } from "../../dashboards/save";
import { toolError } from "../tool-error";
import {
  SAMPLE_ROWS,
  type connectionsParams,
  type createParams,
  type getParams,
  type listParams,
  type PanelInput,
  type panelsParams,
  type previewParams,
  type updateParams,
} from "./schemas";

const LIST_PAGE_SIZE = 20;

interface QuerySample {
  columns: string[];
  rows: Record<string, unknown>[];
  hasMore: boolean;
}

interface PanelResult {
  id: string;
  title?: string | undefined;
  status: "added" | "updated" | "failed";
  sample?: QuerySample;
  notTested?: string;
  error?: string;
}

interface PreparedPanel {
  result: PanelResult;
  change?: PanelChange;
}

interface ResolvedQuery {
  connections: string[];
  query: QuerySpec;
}

interface PanelTestContext extends AbortOptions {
  user: User;
  variables: DashboardVariable[];
}

function dashboardPath(id: string): string {
  return `/dashboards/${id}`;
}

function dashboardVariables({ variables, options }: Dashboard): DashboardVariable[] {
  return [...variables, defaultDatetimeVariable(options.datetimeDefault)];
}

async function requireDashboard(id: string): Promise<Dashboard> {
  const dashboard = await getDashboard(id);
  abort.assert(dashboard, "Dashboard not found");
  return dashboard;
}

async function resolveQuery(names: string[], sql: string, dialect: QueryDialect | undefined): Promise<ResolvedQuery> {
  await permission.connections(names);
  const configs = (await getConnections(names)).filter((c) => c !== null);
  const connections = configs.map((c) => c.id);
  if (dialect === "mongo") return { connections, query: { target: "single", sql, dialect } };
  const engines = configs.map((c) => c.engine);
  const target = targetForEngines(engines);
  const resolved = dialectForEngines(target, engines);
  if (dialect && dialect !== resolved) abort.badRequest(`These connections use the ${resolved} dialect, not ${dialect}`);
  return { connections, query: { target, sql, dialect: resolved } };
}

async function sampleQuery(
  { connections, query }: ResolvedQuery,
  { user, variables, signal }: PanelTestContext,
): Promise<QuerySample> {
  const sql = substituteVariables(query.sql, variables, query.dialect);
  const result = await runGuardedQuery({ ...query, connections, sql, maxRows: SAMPLE_ROWS + 1 }, { actor: actorOf(user), signal });
  return {
    columns: result.columns.map((c) => c.name),
    rows: result.rows.slice(0, SAMPLE_ROWS),
    hasMore: result.rows.length > SAMPLE_ROWS,
  };
}

export async function list({ q, tags, pinned, sort, page = 1 }: z.infer<typeof listParams>) {
  const user = await permission();
  const { rows, total } = await listDashboardsFor(user, {
    q: q ?? "",
    tags: tags ?? [],
    pinnedOnly: pinned ?? false,
    sort: sort ?? DEFAULT_DASHBOARD_SORT,
    limit: LIST_PAGE_SIZE,
    offset: (page - 1) * LIST_PAGE_SIZE,
  });
  const dashboards = rows.map((d) => ({
    id: d.id,
    name: d.name,
    path: dashboardPath(d.id),
    tags: d.tags,
    visibility: dashboardVisibility(d),
    panels: d.panelCount,
    canEdit: d.permissions.includes("edit"),
  }));
  return { dashboards, page, pages: Math.ceil(total / LIST_PAGE_SIZE), total };
}

export async function connections({ q }: z.infer<typeof connectionsParams>) {
  const user = await permission();
  const { rows, total } = await listConnectionOptions({ user, q, tags: [], limit: PAGE_MAX_SIZE });
  return { connections: rows.map(({ id, name, label, engine }) => ({ id, name, label, engine })), total };
}

export async function get({ dashboard: id }: z.infer<typeof getParams>) {
  const user = await permission.dashboard(id);
  const dashboard = await requireDashboard(id);
  const permissions = (await permission.dashboard.checker(user))(dashboard);
  const details = {
    id,
    name: dashboard.name,
    path: dashboardPath(id),
    tags: dashboard.tags,
    visibility: dashboardVisibility(dashboard),
    refreshSeconds: dashboard.refreshSeconds ?? 0,
    showDatetime: dashboard.options.showDatetime ?? false,
    canEdit: permissions.includes("edit"),
  };
  if (!details.canEdit) {
    const locked = await lockedPanelIds(user, dashboard.panels);
    const { panels, variables } = toDashboardView(dashboard, { owner: null, permissions, pinned: false, lockedPanelIds: locked });
    return { ...details, panels: panels.map(({ id: panelId, title, spec }) => ({ id: panelId, title, view: spec.view })), variables };
  }
  const nameById = await connectionNamesById([
    ...dashboard.panels.flatMap((p) => p.connections),
    ...dashboard.variables.flatMap(variableConnections),
  ]);
  const toNames = (ids: string[]) => ids.map((key) => nameById.get(key) ?? key);
  return {
    ...details,
    panels: dashboard.panels.map(({ id: panelId, title, connections: ids, spec, x, y, w, h }) => ({
      id: panelId,
      title,
      connections: toNames(ids),
      sql: spec.query.sql,
      dialect: spec.query.dialect,
      view: spec.view,
      cacheSeconds: spec.cacheSeconds,
      x,
      y,
      w,
      h,
    })),
    variables: dashboard.variables.map((v) => withVariableConnections(v, toNames(variableConnections(v)))),
  };
}

async function previewVariables(id: string | undefined): Promise<DashboardVariable[]> {
  if (!id) return [defaultDatetimeVariable()];
  await permission.dashboard(id);
  return dashboardVariables(await requireDashboard(id));
}

export async function preview(params: z.infer<typeof previewParams>, { signal }: AbortOptions) {
  const user = await permission();
  const variables = withVariableValues(await previewVariables(params.dashboard), params.values ?? {});
  const resolved = await resolveQuery(params.connections, params.sql, params.dialect);
  return sampleQuery(resolved, { user, variables, signal });
}

export async function create({ name, tags, refreshSeconds, showDatetime }: z.infer<typeof createParams>) {
  const dashboard = await createDashboard({ name, tags, showDatetime, refreshSeconds: refreshSeconds || null, shared: false, teams: [] });
  return { id: dashboard.id, name: dashboard.name, path: dashboardPath(dashboard.id) };
}

export async function update({ dashboard, name, tags, refreshSeconds, showDatetime, variables }: z.infer<typeof updateParams>) {
  const patch: DashboardPatch = { name, tags, variables };
  if (refreshSeconds !== undefined) patch.refreshSeconds = refreshSeconds || null;
  if (showDatetime !== undefined) patch.options = { showDatetime };
  await editDashboard(dashboard, patch);
  return { id: dashboard, path: dashboardPath(dashboard), updated: true };
}

function resolvePanelQuery({ connections: names, sql, dialect }: PanelInput, before: Panel | undefined): Promise<ResolvedQuery> | null {
  if (before && !names && !sql && !dialect) return null;
  const saved = before?.spec.query;
  const nextNames = names ?? before?.connections;
  const nextSql = sql ?? saved?.sql;
  if (!nextNames || !nextSql) return null;
  return resolveQuery(nextNames, nextSql, dialect ?? (saved?.dialect === "mongo" ? saved.dialect : undefined));
}

function isComplete({ title, connections: names, sql, view }: PanelInput): boolean {
  return title !== undefined && !!names && !!sql && !!view;
}

async function preparePanel(input: PanelInput, before: Panel | undefined, context: PanelTestContext): Promise<PreparedPanel> {
  const id = input.id ?? v7();
  const title = input.title ?? before?.title;
  const result: PanelResult = { id, title, status: before ? "updated" : "added" };
  try {
    if (!before && !isComplete(input)) {
      abort.badRequest("This dashboard has no panel with this id. A new panel needs title, connections, sql and view");
    }
    const { view, cacheSeconds, w, h } = input;
    const change: PanelChange = { id, title: input.title, view, cacheSeconds, w, h };
    const resolved = await resolvePanelQuery(input, before);
    if (!resolved) return { result, change };
    try {
      result.sample = await sampleQuery(resolved, context);
    } catch (e) {
      if (!(e instanceof MissingVariablesError)) throw e;
      result.notTested = e.message;
    }
    return { result, change: { ...change, ...resolved } };
  } catch (e) {
    return { result: { id, title, status: "failed", error: toolError(e) } };
  }
}

export async function addOrUpdatePanel({ dashboard: id, panels }: z.infer<typeof panelsParams>, { signal }: AbortOptions) {
  const user = await permission.dashboard(id, "edit");
  const dashboard = await requireDashboard(id);
  const byId = new Map(dashboard.panels.map((p) => [p.id, p]));
  const context: PanelTestContext = { user, variables: dashboardVariables(dashboard), signal };
  const prepared = await Promise.all(panels.map((panel) => preparePanel(panel, panel.id ? byId.get(panel.id) : undefined, context)));
  signal.throwIfAborted();
  const changes = prepared.flatMap((p) => p.change ?? []);
  if (changes.length > 0) await savePanels(id, changes);
  return { path: dashboardPath(id), panels: prepared.map((p) => p.result) };
}
