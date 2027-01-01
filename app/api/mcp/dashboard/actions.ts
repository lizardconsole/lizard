import type {
  BlockView,
  Dashboard,
  DashboardOwner,
  DashboardRow,
  DashboardVariable,
  DashboardVisibility,
  Panel,
  PanelPosition,
  QueryDialect,
  QuerySpec,
  VariableView,
} from "@/lib/types";
import type { User } from "@/lib/auth/store";
import type {
  CreateParams,
  GetPanelsParams,
  GetParams,
  ListParams,
  PanelInput,
  RemovePanelsParams,
  RowInput,
  RunPanelsParams,
  SavePanelsParams,
  UpdateParams,
  VariableInput,
} from "./tool";
import { dashboardVariablesSchema, type DashboardPatch } from "@/lib/schemas/dashboard";
import { MCP_MAX_ROWS } from "@/config";
import { abort } from "@/lib/handler";
import { permission, type DashboardAccess } from "@/lib/auth/permission";
import { lockedPanelIds } from "@/lib/auth/session";
import { connectionNamesById, dashboardIdsByPanel, listDashboardsFor, type PanelChange } from "@/lib/metadata/dashboard";
import { toDashboardView } from "@/lib/dashboard-view";
import { appendRow } from "@/lib/dashboard-rows";
import { DEFAULT_AUTOCOMPLETE_LIMIT, unknownVariables, variableConnections, withVariableConnections } from "@/lib/dashboard-variables";
import { assertTemplate } from "@/lib/template";
import { guardSql } from "@/lib/guard/guard";
import { lockKeys, transaction } from "@/lib/metadata";
import { DEFAULT_DASHBOARD_SORT, dashboardVisibility } from "@/lib/types";
import { v7 } from "@/lib/uuid";
import { runPanels, type PanelResultItem } from "../../dashboards/run";
import { createDashboard as saveNewDashboard, editDashboard, removePanels, savePanels } from "../../dashboards/save";
import { requireConnections, requireDashboard, requireEditorApp } from "../access";
import { resolveQuery, shortRows, type ResolvedQuery } from "../query/actions";
import { toolError, type ActionContext } from "../tool-result";

const LIST_PAGE_SIZE = 20;

const WRITE_COMMANDS: ReadonlySet<string> = new Set([
  "INSERT",
  "UPDATE",
  "DELETE",
  "MERGE",
  "REPLACE",
  "TRUNCATE",
  "CREATE",
  "ALTER",
  "DROP",
  "GRANT",
  "REVOKE",
  "COPY",
  "CALL",
]);

interface DashboardListItem {
  id: string;
  name: string;
  path: string;
  tags: string[];
  owner: Pick<DashboardOwner, "id" | "name"> | null;
  visibility: DashboardVisibility;
  teams: string[];
  panels: number;
  canEdit: boolean;
}

interface DashboardList {
  dashboards: DashboardListItem[];
  page: number;
  pages: number;
  total: number;
}

interface DashboardInfo {
  id: string;
  name: string;
  path: string;
  tags: string[];
  visibility: DashboardVisibility;
  refreshSeconds: number;
  showDatetime: boolean;
  canEdit: boolean;
}

interface ViewerPanel {
  id: string;
  title: string;
  view: BlockView;
}

interface ViewerDashboard extends DashboardInfo {
  panels: ViewerPanel[];
  variables: VariableView[];
}

interface EditorPanel extends PanelPosition {
  id: string;
  title: string;
  connections: string[];
}

interface EditorDashboard extends DashboardInfo {
  rows: DashboardRow[];
  panels: EditorPanel[];
  variables: DashboardVariable[];
}

interface LockedPanel extends PanelPosition {
  id: string;
  title: string;
  locked: true;
}

interface PanelDefinition extends EditorPanel {
  sql: string;
  dialect: QueryDialect;
  view: BlockView;
  cacheSeconds: number | undefined;
}

interface PanelDefinitions {
  panels: (PanelDefinition | LockedPanel)[];
}

interface CreatedDashboard {
  id: string;
  name: string;
  path: string;
}

interface UpdatedDashboard {
  id: string;
  path: string;
  updated: true;
  rows: DashboardRow[] | undefined;
}

interface SavedPanel {
  id: string;
  title?: string | undefined;
  status: "added" | "updated" | "failed";
  error?: string;
}

interface SavedPanels {
  path: string;
  panels: SavedPanel[];
}

interface PreparedPanel {
  result: SavedPanel;
  change?: PanelChange;
}

interface PanelRun {
  id: string;
  title: string;
  columns?: string[];
  rows?: unknown[][];
  hasMore?: boolean;
  error?: string | undefined;
}

interface OptionQueryInput {
  connections: string[];
  sql: string;
  dialect?: QueryDialect | undefined;
}

interface OptionQuery extends QuerySpec {
  connections: string[];
}

interface PanelRuns {
  panels: PanelRun[];
}

interface RemovedPanels {
  path: string;
  removed: string[];
}

function dashboardPath(id: string): string {
  return `/dashboards/${id}`;
}

export async function listDashboards(params: ListParams, { user }: ActionContext): Promise<DashboardList> {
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

export async function getDashboard({ dashboard: id }: GetParams, { user }: ActionContext): Promise<ViewerDashboard | EditorDashboard> {
  const dashboard = await requireDashboard(user, id);
  const permissions = (await permission.dashboard.checker(user))(dashboard);
  const info: DashboardInfo = {
    id,
    name: dashboard.name,
    path: dashboardPath(id),
    tags: dashboard.tags,
    visibility: dashboardVisibility(dashboard),
    refreshSeconds: dashboard.refreshSeconds ?? 0,
    showDatetime: dashboard.options.showDatetime ?? false,
    canEdit: permissions.includes("edit"),
  };
  if (!info.canEdit) {
    const locked = await lockedPanelIds(user, dashboard.panels);
    const { panels, variables } = toDashboardView(dashboard, { owner: null, permissions, pinned: false, lockedPanelIds: locked });
    return { ...info, panels: panels.map(({ id: panelId, title, spec }) => ({ id: panelId, title, view: spec.view })), variables };
  }
  const nameById = await connectionNamesById([
    ...dashboard.panels.flatMap((p) => p.connections),
    ...dashboard.variables.flatMap(variableConnections),
  ]);
  const toNames = (ids: string[]) => ids.map((key) => nameById.get(key) ?? key);
  return {
    ...info,
    rows: dashboard.options.rows ?? [],
    panels: dashboard.panels.map(({ id: panelId, title, connections: ids, x, y, w, h }) => ({
      id: panelId,
      title,
      connections: toNames(ids),
      x,
      y,
      w,
      h,
    })),
    variables: dashboard.variables.map((v) => withVariableConnections(v, toNames(variableConnections(v)))),
  };
}

function requireKnown(wanted: string[], known: string[], what: string): void {
  const missing = wanted.filter((key) => !known.includes(key));
  if (missing.length > 0) abort.badRequest(`This dashboard has no ${what} ${missing.join(", ")}`);
}

async function requireDashboardOf(user: User, panelIds: string[], access: DashboardAccess = "view"): Promise<Dashboard> {
  const dashboardIds = await dashboardIdsByPanel(panelIds);
  const missing = panelIds.filter((id) => !dashboardIds.has(id));
  if (missing.length > 0) abort.badRequest(`There is no panel with id ${missing.join(", ")}`);
  const [id, ...others] = new Set(dashboardIds.values());
  if (!id || others.length > 0) abort.badRequest("These panels are on different dashboards. Send the panels of one dashboard at a time");
  return requireDashboard(user, id, access);
}

export async function getPanels({ panels: ids }: GetPanelsParams, { user }: ActionContext): Promise<PanelDefinitions> {
  const dashboard = await requireDashboardOf(user, ids);
  if (!(await permission.can.dashboard(user, dashboard.id, "edit"))) {
    abort.forbidden("Only apps that can edit this dashboard can read its SQL");
  }
  const panels = dashboard.panels.filter((p) => ids.includes(p.id));
  const nameById = await connectionNamesById(panels.flatMap((p) => p.connections));
  const locked = new Set(await lockedPanelIds(user, panels));
  return {
    panels: panels.map(({ id: panelId, title, connections, spec, x, y, w, h }) => {
      if (locked.has(panelId)) return { id: panelId, title, locked: true, x, y, w, h };
      return {
        id: panelId,
        title,
        connections: connections.map((key) => nameById.get(key) ?? key),
        sql: spec.query.sql,
        dialect: spec.query.dialect,
        view: spec.view,
        cacheSeconds: spec.cacheSeconds,
        x,
        y,
        w,
        h,
      };
    }),
  };
}

export async function createDashboard(
  { name, tags, refreshSeconds, showDatetime }: CreateParams,
  { user }: ActionContext,
): Promise<CreatedDashboard> {
  requireEditorApp(user);
  if (!(await permission.can.role(user, "editor")))
    abort.forbidden("The owner of this app needs the editor role on a team to create dashboards");
  const dashboard = await saveNewDashboard(user, {
    name,
    tags,
    showDatetime,
    refreshSeconds: refreshSeconds || null,
    shared: false,
    teams: [],
  });
  return { id: dashboard.id, name: dashboard.name, path: dashboardPath(dashboard.id) };
}

async function resolveOptionQuery(user: User, { connections: names, sql, dialect }: OptionQueryInput): Promise<OptionQuery> {
  const { connections, query } = await resolveQuery(user, names, sql, dialect);
  assertReadOnly(query);
  assertTemplate(query.sql, query.dialect);
  return { ...query, connections };
}

async function toDashboardVariable(user: User, input: VariableInput): Promise<DashboardVariable> {
  if (input.type === "autocomplete") {
    const { limit = DEFAULT_AUTOCOMPLETE_LIMIT, ...rest } = input;
    return { ...rest, limit, ...(await resolveOptionQuery(user, input)) };
  }
  if (input.type !== "select" && input.type !== "multiselect") return input;
  const { source } = input;
  if (source.kind === "static") return { ...input, source };
  return { ...input, source: { ...source, ...(await resolveOptionQuery(user, source)) } };
}

function mergeVariables(saved: DashboardVariable[], changed: DashboardVariable[], removed: string[]): DashboardPatch["variables"] {
  requireKnown(
    removed,
    saved.map((v) => v.name),
    "filter named",
  );
  const byName = new Map(saved.map((v) => [v.name, v]));
  for (const name of removed) byName.delete(name);
  for (const variable of changed) byName.set(variable.name, variable);
  return dashboardVariablesSchema.parse([...byName.values()]);
}

function mergeRows({ options, panels }: Dashboard, changed: RowInput[], removed: string[]): DashboardRow[] {
  const saved = options.rows ?? [];
  requireKnown(
    [...removed, ...changed.flatMap((r) => r.id ?? [])],
    saved.map((r) => r.id),
    "section with id",
  );
  let rows = saved.filter((r) => !removed.includes(r.id));
  for (const { id, title, y } of changed) {
    if (id) {
      rows = rows.map((r) => (r.id === id ? { id, title: title ?? r.title, y: y ?? r.y } : r));
      continue;
    }
    if (!title) abort.badRequest("A new section needs a title");
    const added = appendRow({ rows, panels }, title).rows.slice(-1);
    rows = [...rows, ...added.map((r) => ({ ...r, y: y ?? r.y }))];
  }
  return rows.toSorted((a, b) => a.y - b.y);
}

export async function updateDashboard(params: UpdateParams, { user }: ActionContext): Promise<UpdatedDashboard> {
  const { dashboard: id, name, tags, refreshSeconds, showDatetime, removeVariables, rows, removeRows } = params;
  const variables = params.variables && (await Promise.all(params.variables.map((v) => toDashboardVariable(user, v))));
  return transaction(async () => {
    await lockKeys(`dashboard:${id}`);
    const dashboard = await requireDashboard(user, id, "edit");
    const patch: DashboardPatch = { name, tags };
    if (refreshSeconds !== undefined) patch.refreshSeconds = refreshSeconds || null;
    if (variables || removeVariables) patch.variables = mergeVariables(dashboard.variables, variables ?? [], removeVariables ?? []);
    const options: DashboardPatch["options"] = {};
    if (showDatetime !== undefined) options.showDatetime = showDatetime;
    if (rows || removeRows) options.rows = mergeRows(dashboard, rows ?? [], removeRows ?? []);
    patch.options = options;
    await editDashboard(user, id, patch);
    return { id, path: dashboardPath(id), updated: true, rows: options.rows };
  });
}

function assertReadOnly({ sql, dialect }: QuerySpec): void {
  if (dialect === "mongo") return;
  const { cleanSql } = guardSql(sql, dialect);
  const [command = ""] = cleanSql.split(/\s/, 1);
  if (WRITE_COMMANDS.has(command.toUpperCase())) abort.badRequest(`Only read-only queries can be saved, not ${command.toUpperCase()}`);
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
  return resolveQuery(user, nextNames, nextSql, dialect ?? (saved?.dialect === "mongo" ? saved.dialect : undefined));
}

function isComplete({ title, connections: names, sql, view }: PanelInput): boolean {
  return title !== undefined && !!names && !!sql && !!view;
}

function assertKnownVariables({ sql, dialect }: QuerySpec, variables: DashboardVariable[]): void {
  assertTemplate(sql, dialect);
  const unknown = unknownVariables(sql, variables);
  if (unknown.length > 0) abort.badRequest(`This dashboard has no filter named ${unknown.join(", ")}. Add it with update-dashboard first`);
}

async function assertNewPanel(input: PanelInput): Promise<void> {
  if (input.id && (await dashboardIdsByPanel([input.id])).size > 0) abort.badRequest("This panel is on another dashboard");
  if (!isComplete(input)) abort.badRequest("A new panel needs title, connections, sql and view");
}

async function preparePanel(user: User, { panels, variables }: Dashboard, input: PanelInput): Promise<PreparedPanel> {
  const id = input.id ?? v7();
  const before = panels.find((p) => p.id === id);
  const title = input.title ?? before?.title;
  try {
    if (!before) await assertNewPanel(input);
    const { view, cacheSeconds, x, y, w, h } = input;
    const change: PanelChange = { id, title: input.title, view, cacheSeconds, x, y, w, h };
    const resolved = await resolvePanelQuery(user, input, before);
    if (resolved) {
      assertReadOnly(resolved.query);
      assertKnownVariables(resolved.query, variables);
    }
    return { result: { id, title, status: before ? "updated" : "added" }, change: { ...change, ...resolved } };
  } catch (e) {
    return { result: { id, title, status: "failed", error: toolError(e) } };
  }
}

export async function addOrUpdatePanels({ dashboard: id, panels }: SavePanelsParams, { user }: ActionContext): Promise<SavedPanels> {
  const dashboard = await requireDashboard(user, id, "edit");
  const prepared = await Promise.all(panels.map((panel) => preparePanel(user, dashboard, panel)));
  const changes = prepared.flatMap((p) => p.change ?? []);
  if (changes.length > 0) await savePanels(user, id, changes);
  return { path: dashboardPath(id), panels: prepared.map((p) => p.result) };
}

function viewFields(view: BlockView): (string | undefined)[] {
  switch (view.kind) {
    case "chart":
      return [view.xField, ...view.yFields, view.seriesField];
    case "table":
      return view.columns ?? [];
    case "kanban":
      return [view.groupBy, view.titleField, view.keyField];
    case "gallery":
      return [view.titleField, view.imageField, ...view.fields];
    case "record":
      return [view.titleField, view.subtitleField, view.imageField];
    case "pivot":
      return [view.rowField, view.columnField, view.valueField];
    case "flow":
      return [view.sourceField, view.targetField, view.labelField];
    case "html":
      return [view.field];
    case "document":
      return [];
  }
}

function viewProblem(view: BlockView, columns: string[]): string | undefined {
  if (columns.length === 0) return undefined;
  const missing = viewFields(view).filter((field) => field && !columns.includes(field));
  if (missing.length === 0) return undefined;
  return `The view uses columns that aren't in the result: ${missing.join(", ")}`;
}

export async function runSavedPanels({ panels: ids }: RunPanelsParams, { user, signal }: ActionContext): Promise<PanelRuns> {
  const dashboard = await requireDashboardOf(user, ids);
  const results = new Map<string, PanelResultItem>();
  for await (const item of runPanels(user, dashboard, { panelIds: ids, values: {}, signal })) results.set(item.id, item);
  const panels = dashboard.panels.filter((p) => ids.includes(p.id));
  return {
    panels: panels.map(({ id, title, spec }) => {
      const item = results.get(id);
      if (!item?.result) return { id, title, error: item?.error };
      const columns = item.result.columns.map((c) => c.name);
      return {
        id,
        title,
        columns,
        rows: shortRows(columns, item.result.rows.slice(0, MCP_MAX_ROWS)),
        hasMore: item.result.rows.length > MCP_MAX_ROWS,
        error: viewProblem(spec.view, columns),
      };
    }),
  };
}

export async function removeSavedPanels({ panels: ids }: RemovePanelsParams, { user }: ActionContext): Promise<RemovedPanels> {
  const dashboard = await requireDashboardOf(user, ids, "edit");
  await removePanels(user, dashboard, ids);
  return { path: dashboardPath(dashboard.id), removed: ids };
}
