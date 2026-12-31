import type { Expression, ExpressionBuilder, Selectable, SqlBool } from "kysely";
import type { User } from "@/lib/auth/store";
import { permission } from "@/lib/auth/permission";
import type { DashboardPatch } from "@/lib/schemas/dashboard";
import {
  DASHBOARD_AUDIENCE_PRIVATE,
  DASHBOARD_AUDIENCE_PUBLIC,
  DEFAULT_DASHBOARD_SORT,
  type DashboardSort,
  type BlockSpec,
  type BlockView,
  type Dashboard,
  type DashboardOptions,
  type DashboardVariable,
  type DashboardOwner,
  type DashboardSummary,
  type DashboardUserState,
  type DashboardTeamOption,
  type Panel,
  type PanelPosition,
  type PanelWithSpec,
  type QuerySpec,
} from "@/lib/types";
import { DEFAULT_PANEL_HEIGHT, DEFAULT_PANEL_WIDTH } from "@/config";
import { placePanel } from "@/lib/dashboard-layout";
import { rowsFromExport, toDashboardExport, type DashboardExport, type PanelExport, type RowExport } from "@/lib/dashboard-export";
import { variableConnections, withVariableConnections } from "@/lib/dashboard-variables";
import { isEqual } from "@/lib/is-equal";
import { v7 } from "@/lib/uuid";
import { CrudError } from "@/lib/errors";
import { db, jsonArrayHasAny, lockKeys, transaction } from "@/lib/metadata";
import type { DashboardsTable, DashboardVersionsTable, Database as MetadataSchema, PanelsTable } from "./schema";
import { DASHBOARD_TAGS, hasTag, listTagsInUse, setTags, tagNames } from "./tags";

interface DashboardRow extends Selectable<DashboardsTable> {
  tags: string | null;
}

export interface ListDashboardsOptions {
  userId: string;
  isAdmin?: boolean;
  q?: string;
  tags?: string[];
  ownerId?: string | undefined;
  audience?: string | undefined;
  connections?: string[];
  pinnedOnly?: boolean;
  sort?: DashboardSort | undefined;
  limit?: number;
  offset?: number;
}

export interface DashboardPage {
  rows: Dashboard[];
  total: number;
}

export interface DashboardListQuery {
  q?: string;
  tags?: string[];
  ownerId?: string | undefined;
  audience?: string | undefined;
  connections?: string[];
  limit: number;
  offset?: number;
  pinnedOnly?: boolean;
  sort?: DashboardSort;
}

export interface DashboardListPage {
  rows: DashboardSummary[];
  total: number;
}

export interface AddDashboardInput {
  name: string;
  ownerId: string;
  refreshSeconds?: number | null;
  shared?: boolean;
  teams?: string[];
  tags?: string[];
  variables?: Dashboard["variables"];
  options?: DashboardOptions;
  panels?: DashboardContentPanel[];
}

export type UpdateDashboardFields = DashboardPatch;

export interface DashboardContentPanel extends PanelWithSpec {
  id: string;
}

export interface DashboardContent {
  name?: string | undefined;
  refreshSeconds?: number | null | undefined;
  variables?: Dashboard["variables"] | undefined;
  options?: DashboardPatch["options"];
  panels: DashboardContentPanel[];
  baseVersionId?: number | null | undefined;
}

export interface PanelChange {
  id: string;
  title?: string | undefined;
  connections?: string[] | undefined;
  query?: QuerySpec | undefined;
  view?: BlockView | undefined;
  cacheSeconds?: number | undefined;
  x?: number | undefined;
  y?: number | undefined;
  w?: number | undefined;
  h?: number | undefined;
}

export interface DashboardVersionRow {
  id: number;
  dashboardId: string;
  createdAt: string;
  createdBy: string | null;
  snapshot: DashboardExport;
}

export interface ImportDashboardInput {
  name: string;
  ownerId: string;
  refreshSeconds: number | null | undefined;
  shared: boolean | undefined;
  teams: string[] | undefined;
  tags: string[] | undefined;
  options: DashboardOptions | undefined;
  variables: Dashboard["variables"];
  rows?: RowExport[] | undefined;
  panels: PanelExport[];
}

const DASHBOARD_VERSION_CAP = 100;

function rowToPanel(r: Selectable<PanelsTable>): Panel {
  return {
    id: r.id,
    dashboardId: r.dashboard_id,
    title: r.title,
    connections: JSON.parse(r.connections) as string[],
    spec: JSON.parse(r.chart_spec) as BlockSpec,
    x: r.x,
    y: r.y,
    w: r.w,
    h: r.h,
  };
}

function rowToDashboard(r: DashboardRow, panels: Panel[], teams: string[]): Dashboard {
  return {
    id: r.id,
    name: r.name,
    refreshSeconds: r.refresh_seconds,
    createdAt: r.created_at,
    ownerId: r.owner_id || "",
    options: r.options ? (JSON.parse(r.options) as DashboardOptions) : {},
    shared: !!r.shared,
    teams,
    tags: r.tags ? (JSON.parse(r.tags) as string[]) : [],
    variables: JSON.parse(r.variables || "[]") as Dashboard["variables"],
    panels,
  };
}

function rowToDashboardVersion(r: Selectable<DashboardVersionsTable>): DashboardVersionRow {
  return {
    id: r.id,
    dashboardId: r.dashboard_id,
    createdAt: r.created_at,
    createdBy: r.created_by || null,
    snapshot: JSON.parse(r.snapshot) as DashboardExport,
  };
}

function toDashboardSummary(d: Dashboard, state: DashboardUserState): DashboardSummary {
  return {
    id: d.id,
    name: d.name,
    refreshSeconds: d.refreshSeconds,
    createdAt: d.createdAt,
    options: d.options,
    shared: d.shared,
    teams: d.teams,
    tags: d.tags,
    panelCount: d.panels.length,
    ...state,
  };
}

async function panelsByDashboard(ids: string[]): Promise<Map<string, Panel[]>> {
  if (ids.length === 0) return new Map();
  const rows = await db().selectFrom("panels").selectAll().where("dashboard_id", "in", ids).execute();
  return Map.groupBy(rows.map(rowToPanel), (p) => p.dashboardId);
}

export async function dashboardIdsByPanel(panelIds: string[]): Promise<Map<string, string>> {
  const rows = await db().selectFrom("panels").select(["id", "dashboard_id"]).where("id", "in", panelIds).execute();
  return new Map(rows.map((r) => [r.id, r.dashboard_id]));
}

export async function connectionNamesById(ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return new Map();
  const rows = await db().selectFrom("connections").select(["id", "name"]).where("id", "in", unique).execute();
  return new Map(rows.map((c) => [c.id, c.name]));
}

export async function connectionNames(ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await db().selectFrom("connections").select(["id", "name"]).where("id", "in", ids).execute();
  const nameById = new Map(rows.map((c) => [c.id, c.name]));
  const unknown = ids.filter((id) => !nameById.has(id));
  if (unknown.length > 0) throw new CrudError(`Unknown connection: ${unknown.join(", ")}`, 400);
  return ids.map((id) => nameById.get(id)!);
}

export async function connectionIds(names: string[]): Promise<string[]> {
  if (names.length === 0) return [];
  const rows = await db().selectFrom("connections").select(["id", "name"]).where("name", "in", names).execute();
  const idByName = new Map(rows.map((c) => [c.name, c.id]));
  const unknown = names.filter((name) => !idByName.has(name));
  if (unknown.length > 0) throw new CrudError(`Unknown connection: ${unknown.join(", ")}`, 400);
  return names.map((name) => idByName.get(name)!);
}

async function connectionIdsByKey(keys: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(keys)];
  if (unique.length === 0) return new Map();
  const rows = await db()
    .selectFrom("connections")
    .select(["id", "name"])
    .where((eb) => eb.or([eb("id", "in", unique), eb("name", "in", unique)]))
    .execute();
  return new Map(rows.flatMap((c) => [[c.name, c.id] as const, [c.id, c.id] as const]));
}

async function storedVariables(variables: DashboardVariable[]): Promise<string> {
  const idByKey = await connectionIdsByKey(variables.flatMap(variableConnections));
  return JSON.stringify(
    variables.map((v) =>
      withVariableConnections(
        v,
        variableConnections(v).map((key) => idByKey.get(key) ?? key),
      ),
    ),
  );
}

export async function assertKnownConnections(ids: string[]): Promise<void> {
  const nameById = await connectionNamesById(ids);
  const unknown = [...new Set(ids)].filter((id) => !nameById.has(id));
  if (unknown.length > 0) throw new CrudError(`Unknown connection: ${unknown.join(", ")}`, 400);
}

export async function panelsFromExport<T extends PanelWithSpec>(panels: T[]): Promise<T[]> {
  const keys = [...new Set(panels.flatMap((p) => p.connections))];
  const idByKey = await connectionIdsByKey(keys);
  const unknown = keys.filter((key) => !idByKey.has(key));
  if (unknown.length > 0) throw new CrudError(`Unknown connection: ${unknown.join(", ")}`, 400);
  return panels.map((p) => ({ ...p, connections: p.connections.map((key) => idByKey.get(key)!) }));
}

export async function dashboardExport(dash: Dashboard): Promise<DashboardExport> {
  const keys = [...dash.panels.flatMap((p) => p.connections), ...dash.variables.flatMap(variableConnections)];
  return toDashboardExport(dash, await connectionNamesById(keys));
}

interface PanelColumns {
  title: string;
  connections: string;
  chart_spec: string;
}

function panelColumns(panel: PanelWithSpec): PanelColumns {
  return {
    title: panel.title,
    connections: JSON.stringify(panel.connections),
    chart_spec: JSON.stringify(panel.spec),
  };
}

async function teamsByDashboard(ids: string[]): Promise<Map<string, string[]>> {
  if (ids.length === 0) return new Map();
  const rows = await db().selectFrom("dashboard_teams").select(["dashboard_id", "team_id"]).where("dashboard_id", "in", ids).execute();
  const teams = new Map<string, string[]>();
  for (const r of rows) teams.set(r.dashboard_id, [...(teams.get(r.dashboard_id) ?? []), r.team_id]);
  return teams;
}

async function withPanels(rows: DashboardRow[]): Promise<Dashboard[]> {
  const ids = rows.map((r) => r.id);
  const [panels, teams] = await Promise.all([panelsByDashboard(ids), teamsByDashboard(ids)]);
  return rows.map((r) => rowToDashboard(r, panels.get(r.id) ?? [], teams.get(r.id) ?? []));
}

async function setDashboardTeams(dashboardId: string, teams: string[]): Promise<void> {
  await db().deleteFrom("dashboard_teams").where("dashboard_id", "=", dashboardId).execute();
  const unique = [...new Set(teams)];
  if (unique.length === 0) return;
  await db()
    .insertInto("dashboard_teams")
    .values(unique.map((teamId) => ({ dashboard_id: dashboardId, team_id: teamId })))
    .execute();
}

function dashboardConditions(eb: ExpressionBuilder<MetadataSchema, "dashboards">, opts: ListDashboardsOptions): Expression<SqlBool>[] {
  const { userId, isAdmin = false, q, tags = [], ownerId, audience, connections = [], pinnedOnly = false } = opts;
  const conditions: Expression<SqlBool>[] = [];
  if (pinnedOnly) {
    conditions.push(
      eb.exists(
        eb
          .selectFrom("dashboard_pins")
          .select("dashboard_pins.dashboard_id")
          .whereRef("dashboard_pins.dashboard_id", "=", "dashboards.id")
          .where("dashboard_pins.user_id", "=", userId),
      ),
    );
  }
  if (!isAdmin) {
    conditions.push(
      eb.or([
        eb("dashboards.shared", "=", 1),
        eb("dashboards.owner_id", "=", userId),
        eb(
          "dashboards.id",
          "in",
          eb
            .selectFrom("dashboard_teams")
            .innerJoin("team_members", "team_members.team_id", "dashboard_teams.team_id")
            .select("dashboard_teams.dashboard_id")
            .where("team_members.user_id", "=", userId),
        ),
      ]),
    );
  }
  const term = q?.trim();
  if (term) conditions.push(eb(eb.fn("lower", ["dashboards.name"]), "like", `%${term.toLowerCase()}%`));
  for (const tag of tags) conditions.push(hasTag(DASHBOARD_TAGS, "dashboards", tag));
  if (ownerId) conditions.push(eb("dashboards.owner_id", "=", ownerId));
  if (connections.length > 0) {
    conditions.push(
      eb.exists(
        eb
          .selectFrom("panels")
          .select("panels.id")
          .whereRef("panels.dashboard_id", "=", "dashboards.id")
          .where(jsonArrayHasAny("panels.connections", connections)),
      ),
    );
  }
  if (audience === DASHBOARD_AUDIENCE_PUBLIC) {
    conditions.push(eb("dashboards.shared", "=", 1));
  } else if (audience === DASHBOARD_AUDIENCE_PRIVATE) {
    conditions.push(eb("dashboards.shared", "=", 0));
    conditions.push(
      eb.not(
        eb.exists(
          eb
            .selectFrom("dashboard_teams")
            .select("dashboard_teams.dashboard_id")
            .whereRef("dashboard_teams.dashboard_id", "=", "dashboards.id"),
        ),
      ),
    );
  } else if (audience) {
    conditions.push(eb("dashboards.shared", "=", 0));
    conditions.push(
      eb.exists(
        eb
          .selectFrom("dashboard_teams")
          .select("dashboard_teams.dashboard_id")
          .whereRef("dashboard_teams.dashboard_id", "=", "dashboards.id")
          .where("dashboard_teams.team_id", "=", audience),
      ),
    );
  }
  return conditions;
}

export async function listDashboardTeamsFor(user: User): Promise<DashboardTeamOption[]> {
  return await db()
    .selectFrom("teams")
    .select(["teams.id", "teams.label"])
    .where((eb) =>
      eb(
        "teams.id",
        "in",
        eb
          .selectFrom("dashboard_teams")
          .innerJoin("dashboards", "dashboards.id", "dashboard_teams.dashboard_id")
          .select("dashboard_teams.team_id")
          .where("dashboards.shared", "=", 0)
          .where((inner) => inner.and(dashboardConditions(inner, { userId: user.id, isAdmin: user.isAdmin }))),
      ),
    )
    .orderBy("teams.label")
    .execute();
}

export async function listDashboardOwnersFor(user: User): Promise<DashboardOwner[]> {
  const rows = await db()
    .selectFrom("users")
    .select(["users.id", "users.name", "users.email"])
    .where((eb) =>
      eb(
        "users.id",
        "in",
        eb
          .selectFrom("dashboards")
          .select("dashboards.owner_id")
          .where((inner) => inner.and(dashboardConditions(inner, { userId: user.id, isAdmin: user.isAdmin }))),
      ),
    )
    .orderBy("users.name")
    .orderBy("users.email")
    .execute();
  return rows;
}

const DASHBOARD_ORDER: Record<DashboardSort, ["dashboards.created_at" | "dashboards.name", "asc" | "desc"]> = {
  newest: ["dashboards.created_at", "desc"],
  oldest: ["dashboards.created_at", "asc"],
  name: ["dashboards.name", "asc"],
  name_desc: ["dashboards.name", "desc"],
};

export async function listDashboards(opts: ListDashboardsOptions): Promise<DashboardPage> {
  const { limit = 50, offset = 0, sort = DEFAULT_DASHBOARD_SORT } = opts;
  const [column, direction] = DASHBOARD_ORDER[sort];
  const counted = await db()
    .selectFrom("dashboards")
    .select((eb) => eb.fn.countAll().as("n"))
    .where((eb) => eb.and(dashboardConditions(eb, opts)))
    .executeTakeFirst();
  const rows = await db()
    .selectFrom("dashboards")
    .selectAll("dashboards")
    .select(tagNames(DASHBOARD_TAGS, "dashboards").as("tags"))
    .where((eb) => eb.and(dashboardConditions(eb, opts)))
    .orderBy(column, direction)
    .orderBy("dashboards.id", direction)
    .limit(limit)
    .offset(offset)
    .execute();
  return { rows: await withPanels(rows), total: Number(counted?.n ?? 0) };
}

export async function listDashboardsFor(
  user: User,
  { q = "", tags = [], ownerId, audience, connections = [], limit, offset = 0, pinnedOnly = false, sort }: DashboardListQuery,
): Promise<DashboardListPage> {
  const pinned = await listPinnedDashboardIds(user.id);
  const page = await listDashboards({
    userId: user.id,
    isAdmin: user.isAdmin,
    q,
    tags,
    ownerId,
    audience,
    connections,
    pinnedOnly,
    sort,
    limit,
    offset,
  });
  const permissionsFor = await permission.dashboard.checker(user);
  const ownerIds = [...new Set(page.rows.map((d) => d.ownerId).filter(Boolean))];
  const owners =
    ownerIds.length === 0 ? [] : await db().selectFrom("users").select(["id", "name", "email"]).where("id", "in", ownerIds).execute();
  const ownerById = new Map(owners.map((o) => [o.id, o]));
  return {
    rows: page.rows.map((d) =>
      toDashboardSummary(d, {
        owner: ownerById.get(d.ownerId) ?? null,
        permissions: permissionsFor(d),
        pinned: pinned.has(d.id),
      }),
    ),
    total: page.total,
  };
}

export async function getDashboard(id: string): Promise<Dashboard | null> {
  const row = await db()
    .selectFrom("dashboards")
    .selectAll("dashboards")
    .select(tagNames(DASHBOARD_TAGS, "dashboards").as("tags"))
    .where("dashboards.id", "=", id)
    .executeTakeFirst();
  if (!row) return null;
  const [dashboard] = await withPanels([row]);
  return dashboard ?? null;
}

export type DashboardVariablesView = Pick<Dashboard, "variables" | "options">;

export async function getDashboardVariables(id: string): Promise<DashboardVariablesView> {
  const row = await db().selectFrom("dashboards").select(["variables", "options"]).where("id", "=", id).executeTakeFirst();
  if (!row) throw new CrudError("Dashboard not found", 404);
  return {
    variables: JSON.parse(row.variables || "[]") as Dashboard["variables"],
    options: row.options ? (JSON.parse(row.options) as DashboardOptions) : {},
  };
}

export async function getPanel(dashboardId: string, id: string): Promise<Panel | null> {
  const row = await db().selectFrom("panels").selectAll().where("id", "=", id).where("dashboard_id", "=", dashboardId).executeTakeFirst();
  return row ? rowToPanel(row) : null;
}

export function listDashboardTags(): Promise<string[]> {
  return listTagsInUse(DASHBOARD_TAGS);
}

async function insertPanels(dashboardId: string, panels: PanelWithSpec[], panelIds: string[]): Promise<void> {
  if (panels.length === 0) return;
  await assertKnownConnections(panels.flatMap((p) => p.connections));
  await db()
    .insertInto("panels")
    .values(
      panels.map((p, i) => ({
        id: panelIds[i] ?? v7(),
        dashboard_id: dashboardId,
        ...panelColumns(p),
        x: p.x,
        y: p.y,
        w: p.w,
        h: p.h,
      })),
    )
    .execute();
}

export async function addDashboard(input: AddDashboardInput): Promise<Dashboard> {
  const id = v7();
  await transaction(async () => {
    await db()
      .insertInto("dashboards")
      .values({
        id,
        name: input.name,
        refresh_seconds: input.refreshSeconds ?? null,
        owner_id: input.ownerId,
        shared: input.shared ? 1 : 0,
        variables: await storedVariables(input.variables ?? []),
        options: JSON.stringify(input.options ?? {}),
      })
      .execute();
    await setTags(DASHBOARD_TAGS, id, input.tags ?? []);
    await setDashboardTeams(id, input.teams ?? []);
    const panels = input.panels ?? [];
    await insertPanels(
      id,
      panels,
      panels.map((p) => p.id),
    );
  });
  return (await getDashboard(id))!;
}

async function recordVersionIfChanged(before: Dashboard, savedBy: string | null): Promise<void> {
  const after = await getDashboard(before.id);
  if (!after) return;
  const snapshot = toDashboardExport(after, new Map());
  if (isEqual(snapshot, toDashboardExport(before, new Map()))) return;
  await addDashboardVersion(before.id, savedBy, snapshot);
}

export async function updateDashboard(id: string, fields: UpdateDashboardFields, savedBy: string | null = null): Promise<void> {
  await transaction(async () => {
    await lockKeys(`dashboard:${id}`);
    const existing = await getDashboard(id);
    if (!existing) return;
    const options = { ...existing.options, ...fields.options };
    await db()
      .updateTable("dashboards")
      .set({
        name: fields.name ?? existing.name,
        refresh_seconds: fields.refreshSeconds === undefined ? existing.refreshSeconds : fields.refreshSeconds,
        variables: await storedVariables(fields.variables ?? existing.variables),
        shared: (fields.shared ?? existing.shared) ? 1 : 0,
        owner_id: fields.ownerId ?? existing.ownerId,
        options: JSON.stringify(options),
      })
      .where("id", "=", id)
      .execute();
    if (fields.tags !== undefined) await setTags(DASHBOARD_TAGS, id, fields.tags);
    if (fields.teams !== undefined) await setDashboardTeams(id, fields.teams);
    await recordVersionIfChanged(existing, savedBy);
  });
}

async function writePanel(dashboardId: string, panel: DashboardContentPanel, before: Panel | undefined): Promise<void> {
  const { id, x, y, w, h } = panel;
  const values = { ...panelColumns(panel), x, y, w, h };
  if (!before) {
    await db()
      .insertInto("panels")
      .values({ id, dashboard_id: dashboardId, ...values })
      .execute();
    return;
  }
  const saved = { ...panelColumns(before), x: before.x, y: before.y, w: before.w, h: before.h };
  if (isEqual(values, saved)) return;
  await db().updateTable("panels").set(values).where("id", "=", id).where("dashboard_id", "=", dashboardId).execute();
}

function changedPanel(change: PanelChange, before: Panel | undefined, position: PanelPosition): DashboardContentPanel {
  const title = change.title ?? before?.title;
  const connections = change.connections ?? before?.connections;
  const query = change.query ?? before?.spec.query;
  const view = change.view ?? before?.spec.view;
  if (title === undefined || !connections || !query || !view) throw new CrudError(`Panel ${change.id} no longer exists`, 409);
  const cacheSeconds = change.cacheSeconds ?? before?.spec.cacheSeconds;
  return { id: change.id, title, connections, spec: { ...before?.spec, query, view, cacheSeconds }, ...position };
}

export async function saveDashboardPanels(id: string, changes: PanelChange[], savedBy: string | null): Promise<DashboardContentPanel[]> {
  return transaction(async () => {
    await lockKeys(`dashboard:${id}`);
    const existing = await getDashboard(id);
    if (!existing) throw new CrudError("Dashboard not found", 404);
    await assertKnownConnections(changes.flatMap((c) => c.connections ?? []));
    const rows = existing.options.rows ?? [];
    const current = new Map(existing.panels.map((p) => [p.id, p]));
    const placed = new Map<string, PanelPosition>(current);
    const saved: DashboardContentPanel[] = [];
    for (const change of changes) {
      const before = current.get(change.id);
      const w = change.w ?? before?.w ?? DEFAULT_PANEL_WIDTH;
      const h = change.h ?? before?.h ?? DEFAULT_PANEL_HEIGHT;
      const start = before ?? placePanel({ rows, panels: [...placed.values()] }, { w, h });
      const position = { x: change.x ?? start.x, y: change.y ?? start.y, w, h };
      placed.set(change.id, position);
      const panel = changedPanel(change, before, position);
      await writePanel(id, panel, before);
      saved.push(panel);
    }
    await recordVersionIfChanged(existing, savedBy);
    return saved;
  });
}

export async function removeDashboardPanels(id: string, panelIds: string[], savedBy: string | null): Promise<void> {
  await transaction(async () => {
    await lockKeys(`dashboard:${id}`);
    const existing = await getDashboard(id);
    if (!existing) throw new CrudError("Dashboard not found", 404);
    await db().deleteFrom("panels").where("dashboard_id", "=", id).where("id", "in", panelIds).execute();
    await recordVersionIfChanged(existing, savedBy);
  });
}

export async function saveDashboardContent(id: string, content: DashboardContent, savedBy: string | null): Promise<boolean> {
  return transaction(async () => {
    await lockKeys(`dashboard:${id}`);
    const existing = await getDashboard(id);
    if (!existing) return false;
    if (content.baseVersionId !== undefined) {
      const latest = await latestDashboardVersion(id);
      if ((latest?.id ?? null) !== content.baseVersionId) {
        const by = latest?.authorName ? ` by ${latest.authorName}` : "";
        throw new CrudError(
          `This dashboard was saved${by} while you were editing. Reload to see their changes, then apply yours again.`,
          409,
        );
      }
    }
    const kept = new Set(content.panels.map((p) => p.id));
    const removed = existing.panels.filter((p) => !kept.has(p.id)).map((p) => p.id);
    if (removed.length > 0) await db().deleteFrom("panels").where("dashboard_id", "=", id).where("id", "in", removed).execute();
    const current = new Map(existing.panels.map((p) => [p.id, p]));
    await assertKnownConnections(content.panels.flatMap((p) => p.connections));
    for (const p of content.panels) await writePanel(id, p, current.get(p.id));
    const options = { ...existing.options, ...content.options };
    await db()
      .updateTable("dashboards")
      .set({
        name: content.name ?? existing.name,
        refresh_seconds: content.refreshSeconds === undefined ? existing.refreshSeconds : content.refreshSeconds,
        variables: await storedVariables(content.variables ?? existing.variables),
        options: JSON.stringify(options),
      })
      .where("id", "=", id)
      .execute();
    await recordVersionIfChanged(existing, savedBy);
    return true;
  });
}

export async function deleteDashboard(id: string): Promise<void> {
  await transaction(async () => {
    await db().deleteFrom("panels").where("dashboard_id", "=", id).execute();
    await db().deleteFrom("dashboard_pins").where("dashboard_id", "=", id).execute();
    await db().deleteFrom("dashboard_versions").where("dashboard_id", "=", id).execute();
    await db().deleteFrom("dashboard_tags").where("dashboard_id", "=", id).execute();
    await db().deleteFrom("dashboard_teams").where("dashboard_id", "=", id).execute();
    await db().deleteFrom("dashboards").where("id", "=", id).execute();
  });
}

export async function listPinnedDashboardIds(userId: string): Promise<Set<string>> {
  const rows = await db().selectFrom("dashboard_pins").select("dashboard_id").where("user_id", "=", userId).execute();
  return new Set(rows.map((r) => r.dashboard_id));
}

export async function setDashboardPinned(userId: string, dashboardId: string, pinned: boolean): Promise<void> {
  if (pinned) {
    await db()
      .insertInto("dashboard_pins")
      .values({ user_id: userId, dashboard_id: dashboardId })
      .onConflict((oc) => oc.doNothing())
      .execute();
  } else {
    await db().deleteFrom("dashboard_pins").where("user_id", "=", userId).where("dashboard_id", "=", dashboardId).execute();
  }
}

export async function addDashboardVersion(dashboardId: string, createdBy: string | null, snapshot: DashboardExport): Promise<void> {
  await transaction(async () => {
    await lockKeys(`dashboard_versions:${dashboardId}`);
    await db()
      .insertInto("dashboard_versions")
      .values({ dashboard_id: dashboardId, created_by: createdBy, snapshot: JSON.stringify(snapshot) })
      .execute();
    const latest = await db()
      .selectFrom("dashboard_versions")
      .select((eb) => eb.fn.max("id").as("maxId"))
      .where("dashboard_id", "=", dashboardId)
      .executeTakeFirst();
    if (latest?.maxId != null) {
      await db()
        .deleteFrom("dashboard_versions")
        .where("dashboard_id", "=", dashboardId)
        .where("id", "<=", Number(latest.maxId) - DASHBOARD_VERSION_CAP)
        .execute();
    }
  });
}

export interface LatestDashboardVersion {
  id: number;
  createdAt: string;
  authorName: string | null;
}

export async function latestDashboardVersion(dashboardId: string): Promise<LatestDashboardVersion | null> {
  const row = await db()
    .selectFrom("dashboard_versions")
    .leftJoin("users", "users.id", "dashboard_versions.created_by")
    .select(["dashboard_versions.id", "dashboard_versions.created_at", "users.name", "users.email"])
    .where("dashboard_versions.dashboard_id", "=", dashboardId)
    .orderBy("dashboard_versions.id", "desc")
    .limit(1)
    .executeTakeFirst();
  if (!row) return null;
  return { id: row.id, createdAt: row.created_at, authorName: row.name ?? row.email ?? null };
}

export async function listDashboardVersions(dashboardId: string): Promise<DashboardVersionRow[]> {
  const rows = await db()
    .selectFrom("dashboard_versions")
    .selectAll()
    .where("dashboard_id", "=", dashboardId)
    .orderBy("id", "desc")
    .execute();
  return rows.map(rowToDashboardVersion);
}

export async function getDashboardVersion(dashboardId: string, versionId: number): Promise<DashboardVersionRow | null> {
  const row = await db()
    .selectFrom("dashboard_versions")
    .selectAll()
    .where("dashboard_id", "=", dashboardId)
    .where("id", "=", versionId)
    .executeTakeFirst();
  return row ? rowToDashboardVersion(row) : null;
}

export async function restoreDashboardVersion(dashboardId: string, versionId: number, restoredBy: string | null): Promise<boolean> {
  return transaction(async () => {
    await lockKeys(`dashboard:${dashboardId}`);
    const version = await getDashboardVersion(dashboardId, versionId);
    if (!version) return false;
    const { snapshot } = version;
    const existing = await getDashboard(dashboardId);
    if (!existing) return false;
    const panelIds = snapshot.panels.map(() => v7());
    const options: DashboardOptions = { ...existing.options, rows: rowsFromExport(snapshot.rows) };
    if (snapshot.showDatetime !== undefined) options.showDatetime = snapshot.showDatetime;
    if (snapshot.datetimeDefault !== undefined) options.datetimeDefault = snapshot.datetimeDefault;
    await db()
      .updateTable("dashboards")
      .set({
        name: snapshot.name,
        refresh_seconds: snapshot.refreshSeconds,
        variables: JSON.stringify(snapshot.variables),
        options: JSON.stringify(options),
      })
      .where("id", "=", dashboardId)
      .execute();
    await db().deleteFrom("panels").where("dashboard_id", "=", dashboardId).execute();
    await insertPanels(dashboardId, snapshot.panels, panelIds);
    await recordVersionIfChanged(existing, restoredBy);
    return true;
  });
}

export async function importDashboard(input: ImportDashboardInput): Promise<Dashboard> {
  const id = v7();
  await transaction(async () => {
    const panelIds = input.panels.map(() => v7());
    const rows = rowsFromExport(input.rows);
    await db()
      .insertInto("dashboards")
      .values({
        id,
        name: input.name,
        refresh_seconds: input.refreshSeconds ?? null,
        owner_id: input.ownerId,
        shared: input.shared ? 1 : 0,
        options: JSON.stringify({ ...input.options, ...(rows.length > 0 && { rows }) }),
        variables: await storedVariables(input.variables),
      })
      .execute();
    await setTags(DASHBOARD_TAGS, id, input.tags ?? []);
    await setDashboardTeams(id, input.teams ?? []);
    await insertPanels(id, await panelsFromExport(input.panels), panelIds);
  });
  return (await getDashboard(id))!;
}
