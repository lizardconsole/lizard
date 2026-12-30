import type { McpServer } from "@modelcontextprotocol/server";
import type { z } from "zod";
import type { Panel } from "@/lib/types";
import type { User } from "@/lib/auth/store";
import type { DashboardPatch } from "@/lib/schemas/dashboard";
import { abort } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { lockedPanelIds } from "@/lib/auth/session";
import { connectionNamesById, listDashboardsFor, type PanelChange } from "@/lib/metadata/dashboard";
import { toDashboardView } from "@/lib/dashboard-view";
import { variableConnections, withVariableConnections } from "@/lib/dashboard-variables";
import { DEFAULT_DASHBOARD_SORT, dashboardVisibility } from "@/lib/types";
import { v7 } from "@/lib/uuid";
import { createDashboard, editDashboard, savePanels } from "../../dashboards/save";
import { requireConnections, requireDashboard, requireEditorApp } from "../access";
import { resolveQuery, type ResolvedQuery } from "../query/tool";
import { toolError, toToolResult, type ActionContext } from "../tool-result";
import { inputSchema, type createParams, type getParams, type listParams, type PanelInput, type panelsParams, type updateParams } from "./schemas";

const DESCRIPTION = "Manage dashboards and their panels. Filters in SQL: status = ${status | quote}, created_at >= ${_from}";

const LIST_PAGE_SIZE = 20;

interface PanelResult {
  id: string;
  title?: string | undefined;
  status: "added" | "updated" | "failed";
  error?: string;
}

interface PreparedPanel {
  result: PanelResult;
  change?: PanelChange;
}

function dashboardPath(id: string): string {
  return `/dashboards/${id}`;
}

async function list(params: z.infer<typeof listParams>, { user }: ActionContext) {
  const { page = 1 } = params;
  const configs = await requireConnections(user, params.connections ?? []);
  const { rows, total } = await listDashboardsFor(user, {
    q: params.q ?? "",
    tags: params.tags ?? [],
    ownerId: params.owner,
    audience: params.audience,
    connections: configs.map((c) => c.id),
    pinnedOnly: params.pinned ?? false,
    sort: params.sort ?? DEFAULT_DASHBOARD_SORT,
    limit: LIST_PAGE_SIZE,
    offset: (page - 1) * LIST_PAGE_SIZE,
  });
  const dashboards = rows.map((d) => ({
    id: d.id,
    name: d.name,
    path: dashboardPath(d.id),
    tags: d.tags,
    owner: d.owner && { id: d.owner.id, name: d.owner.name },
    visibility: dashboardVisibility(d),
    teams: d.teams,
    panels: d.panelCount,
    canEdit: d.permissions.includes("edit"),
  }));
  return { dashboards, page, pages: Math.ceil(total / LIST_PAGE_SIZE), total };
}

async function get({ dashboard: id }: z.infer<typeof getParams>, { user }: ActionContext) {
  const dashboard = await requireDashboard(user, id);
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
    rows: (dashboard.options.rows ?? []).map(({ title, y }) => ({ title, y })),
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

async function create({ name, tags, refreshSeconds, showDatetime }: z.infer<typeof createParams>, { user }: ActionContext) {
  requireEditorApp(user);
  if (!(await permission.can.role(user, "editor"))) abort.forbidden("The owner of this app needs the editor role on a team to create dashboards");
  const dashboard = await createDashboard(user, {
    name,
    tags,
    showDatetime,
    refreshSeconds: refreshSeconds || null,
    shared: false,
    teams: [],
  });
  return { id: dashboard.id, name: dashboard.name, path: dashboardPath(dashboard.id) };
}

async function update(params: z.infer<typeof updateParams>, { user }: ActionContext) {
  const { dashboard: id, name, tags, refreshSeconds, showDatetime, variables } = params;
  await requireDashboard(user, id, "edit");
  const patch: DashboardPatch = { name, tags, variables };
  if (refreshSeconds !== undefined) patch.refreshSeconds = refreshSeconds || null;
  if (showDatetime !== undefined) patch.options = { showDatetime };
  await editDashboard(user, id, patch);
  return { id, path: dashboardPath(id), updated: true };
}

function resolvePanelQuery(
  user: User,
  { connections: names, sql, dialect }: PanelInput,
  before: Panel | undefined,
): Promise<ResolvedQuery> | null {
  if (before && !names && !sql && !dialect) return null;
  const saved = before?.spec.query;
  const nextNames = names ?? before?.connections;
  const nextSql = sql ?? saved?.sql;
  if (!nextNames || !nextSql) return null;
  return resolveQuery(user, nextNames, nextSql,dialect ?? (saved?.dialect === "mongo" ? saved.dialect : undefined));
}

function isComplete({ title, connections: names, sql, view }: PanelInput): boolean {
  return title !== undefined && !!names && !!sql && !!view;
}

async function preparePanel(user: User, input: PanelInput, before: Panel | undefined): Promise<PreparedPanel> {
  const id = input.id ?? v7();
  const title = input.title ?? before?.title;
  try {
    if (!before && !isComplete(input)) {
      abort.badRequest("This dashboard has no panel with this id. A new panel needs title, connections, sql and view");
    }
    const { view, cacheSeconds, x, y, w, h } = input;
    const change: PanelChange = { id, title: input.title, view, cacheSeconds, x, y, w, h };
    const resolved = await resolvePanelQuery(user, input, before);
    return { result: { id, title, status: before ? "updated" : "added" }, change: { ...change, ...resolved } };
  } catch (e) {
    return { result: { id, title, status: "failed", error: toolError(e) } };
  }
}

async function addOrUpdatePanels({ dashboard: id, panels }: z.infer<typeof panelsParams>, { user }: ActionContext) {
  const dashboard = await requireDashboard(user, id, "edit");
  const byId = new Map(dashboard.panels.map((p) => [p.id, p]));
  const prepared = await Promise.all(panels.map((panel) => preparePanel(user, panel, panel.id ? byId.get(panel.id) : undefined)));
  const changes = prepared.flatMap((p) => p.change ?? []);
  if (changes.length > 0) await savePanels(user, id, changes);
  return { path: dashboardPath(id), panels: prepared.map((p) => p.result) };
}

export function registerDashboardTool(server: McpServer, user: User): void {
  server.registerTool("dashboard", { title: "Dashboards", description: DESCRIPTION, inputSchema }, ({ request }, ctx) =>
    toToolResult(async () => {
      const context: ActionContext = { user, signal: ctx.mcpReq.signal };
      switch (request.action) {
        case "list":
          return list(request.params, context);
        case "get":
          return get(request.params, context);
        case "create":
          return create(request.params, context);
        case "update":
          return update(request.params, context);
        case "save-panels":
          return addOrUpdatePanels(request.params, context);
      }
    }),
  );
}
