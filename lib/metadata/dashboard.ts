import { sql, type Expression, type ExpressionBuilder, type RawBuilder, type Selectable, type SqlBool } from "kysely";
import type { User } from "@/lib/auth/store";
import { filterReadablePanels } from "@/lib/auth/session";
import type { DashboardPatch } from "@/lib/schemas/dashboard";
import type { BlockSpec, Dashboard, DashboardOptions, DashboardSummary, Panel, PanelLayoutItem, PanelPosition } from "@/lib/types";
import { rowsFromExport, type DashboardExport, type PanelExport, type RowExport } from "@/lib/dashboard-export";
import { v7 } from "@/lib/uuid";
import { DIALECT, db, jsonEach, lockKeys, transaction } from "./db";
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
  pinnedOnly?: boolean;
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
  limit: number;
  offset?: number;
  pinnedOnly?: boolean;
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
  tags?: string[];
  teamIds?: string[];
  variables?: Dashboard["variables"];
  options?: DashboardOptions;
}

export type UpdateDashboardFields = DashboardPatch;

export interface UpdatePanelFields {
  spec: BlockSpec | undefined;
  x: number | undefined;
  y: number | undefined;
  w: number | undefined;
  h: number | undefined;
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
  tags: string[] | undefined;
  teamIds: string[] | undefined;
  options: DashboardOptions | undefined;
  variables: Dashboard["variables"];
  rows?: RowExport[] | undefined;
  panels: PanelExport[];
}

const DEFAULT_PANEL_POSITION: PanelPosition = { x: 0, y: 0, w: 6, h: 8 };
const DASHBOARD_VERSION_CAP = 100;

function rowToPanel(r: Selectable<PanelsTable>): Panel {
  return {
    id: r.id,
    dashboardId: r.dashboard_id,
    spec: JSON.parse(r.chart_spec) as BlockSpec,
    x: r.x,
    y: r.y,
    w: r.w,
    h: r.h,
  };
}

function rowToDashboard(r: DashboardRow, panels: Panel[], teamIds: string[]): Dashboard {
  return {
    id: r.id,
    name: r.name,
    refreshSeconds: r.refresh_seconds,
    createdAt: r.created_at,
    ownerId: r.owner_id || "",
    options: r.options ? (JSON.parse(r.options) as DashboardOptions) : {},
    shared: !!r.shared,
    tags: r.tags ? (JSON.parse(r.tags) as string[]) : [],
    teamIds,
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

function toDashboardSummary(d: Dashboard, pinned: boolean): DashboardSummary {
  return {
    id: d.id,
    name: d.name,
    refreshSeconds: d.refreshSeconds,
    createdAt: d.createdAt,
    ownerId: d.ownerId,
    options: d.options,
    shared: d.shared,
    teamIds: d.teamIds,
    tags: d.tags,
    panelCount: d.panels.length,
    pinned,
  };
}

async function panelsByDashboard(ids: string[]): Promise<Map<string, Panel[]>> {
  if (ids.length === 0) return new Map();
  const rows = await db().selectFrom("panels").selectAll().where("dashboard_id", "in", ids).execute();
  return Map.groupBy(rows.map(rowToPanel), (p) => p.dashboardId);
}

async function dashboardTeamsByDashboard(ids: string[]): Promise<Map<string, string[]>> {
  if (ids.length === 0) return new Map();
  const rows = await db().selectFrom("dashboard_teams").select(["dashboard_id", "team_id"]).where("dashboard_id", "in", ids).execute();
  return new Map(
    Map.groupBy(rows, (r) => r.dashboard_id)
      .entries()
      .map(([dashboardId, group]) => [dashboardId, group.map((r) => r.team_id)] as const),
  );
}

async function withPanelsAndTeams(rows: DashboardRow[]): Promise<Dashboard[]> {
  const ids = rows.map((r) => r.id);
  const [panels, teams] = await Promise.all([panelsByDashboard(ids), dashboardTeamsByDashboard(ids)]);
  return rows.map((r) => rowToDashboard(r, panels.get(r.id) ?? [], teams.get(r.id) ?? []));
}

const PANEL_CONNECTIONS = sql.raw(
  DIALECT === "postgres"
    ? jsonEach("p.chart_spec::jsonb -> 'query' -> 'connections'", "jc")
    : "json_each(p.chart_spec, '$.query.connections') jc",
);

function hasReadablePanel(userId: string): RawBuilder<SqlBool> {
  return sql<SqlBool>`(
    dashboards.owner_id = ${userId}
    OR NOT EXISTS (SELECT 1 FROM panels p WHERE p.dashboard_id = dashboards.id)
    OR EXISTS (
      SELECT 1 FROM panels p
       WHERE p.dashboard_id = dashboards.id
         AND NOT EXISTS (
           SELECT 1 FROM ${PANEL_CONNECTIONS}
            WHERE NOT EXISTS (
              SELECT 1 FROM connections c
                JOIN team_connections tc ON tc.connection_id = c.id
                JOIN team_members tm ON tm.team_id = tc.team_id
               WHERE (c.name = jc.value OR c.id = jc.value) AND tm.user_id = ${userId}
            )
         )
    )
  )`;
}

function dashboardConditions(eb: ExpressionBuilder<MetadataSchema, "dashboards">, opts: ListDashboardsOptions): Expression<SqlBool>[] {
  const { userId, isAdmin = false, q, tags = [], pinnedOnly = false } = opts;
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
    conditions.push(hasReadablePanel(userId));
  }
  const term = q?.trim();
  if (term) conditions.push(eb(eb.fn("lower", ["dashboards.name"]), "like", `%${term.toLowerCase()}%`));
  for (const tag of tags) conditions.push(hasTag(DASHBOARD_TAGS, "dashboards", tag));
  return conditions;
}

export async function listDashboards(opts: ListDashboardsOptions): Promise<DashboardPage> {
  const { limit = 50, offset = 0 } = opts;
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
    .orderBy("dashboards.created_at", "desc")
    .limit(limit)
    .offset(offset)
    .execute();
  return { rows: await withPanelsAndTeams(rows), total: Number(counted?.n ?? 0) };
}

export async function listDashboardsFor(
  user: User,
  { q = "", tags = [], limit, offset = 0, pinnedOnly = false }: DashboardListQuery,
): Promise<DashboardListPage> {
  const pinned = await listPinnedDashboardIds(user.id);
  const page = await listDashboards({ userId: user.id, isAdmin: user.isAdmin, q, tags, pinnedOnly, limit, offset });
  const rows = await Promise.all(page.rows.map(async (d) => toDashboardSummary(await filterReadablePanels(user, d), pinned.has(d.id))));
  return { rows, total: page.total };
}

export async function getDashboard(id: string): Promise<Dashboard | null> {
  const row = await db()
    .selectFrom("dashboards")
    .selectAll("dashboards")
    .select(tagNames(DASHBOARD_TAGS, "dashboards").as("tags"))
    .where("dashboards.id", "=", id)
    .executeTakeFirst();
  if (!row) return null;
  const [dashboard] = await withPanelsAndTeams([row]);
  return dashboard ?? null;
}

export async function getDashboardOwner(id: string): Promise<string | null> {
  const row = await db().selectFrom("dashboards").select("owner_id").where("id", "=", id).executeTakeFirst();
  return row?.owner_id ?? null;
}

export function listDashboardTags(): Promise<string[]> {
  return listTagsInUse(DASHBOARD_TAGS);
}

async function insertDashboardTeams(dashboardId: string, teamIds: string[]): Promise<void> {
  if (teamIds.length === 0) return;
  await db()
    .insertInto("dashboard_teams")
    .values(teamIds.map((teamId) => ({ dashboard_id: dashboardId, team_id: teamId })))
    .execute();
}

async function insertPanels(dashboardId: string, panels: PanelExport[], panelIds: string[]): Promise<void> {
  if (panels.length === 0) return;
  await db()
    .insertInto("panels")
    .values(
      panels.map((p, i) => ({
        id: panelIds[i] ?? v7(),
        dashboard_id: dashboardId,
        chart_spec: JSON.stringify(p.spec),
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
        shared: input.shared === false ? 0 : 1,
        variables: JSON.stringify(input.variables ?? []),
        options: JSON.stringify(input.options ?? {}),
      })
      .execute();
    await setTags(DASHBOARD_TAGS, id, input.tags ?? []);
    await insertDashboardTeams(id, input.teamIds ?? []);
  });
  return (await getDashboard(id))!;
}

export async function updateDashboard(id: string, fields: UpdateDashboardFields): Promise<void> {
  await transaction(async () => {
    await lockKeys(`dashboard:${id}`);
    const existing = await getDashboard(id);
    if (!existing) return;
    await db()
      .updateTable("dashboards")
      .set({
        name: fields.name ?? existing.name,
        refresh_seconds: fields.refreshSeconds === undefined ? existing.refreshSeconds : fields.refreshSeconds,
        variables: JSON.stringify(fields.variables ?? existing.variables),
        shared: (fields.shared ?? existing.shared) ? 1 : 0,
        options: JSON.stringify({ ...existing.options, ...fields.options }),
      })
      .where("id", "=", id)
      .execute();
    if (fields.tags !== undefined) await setTags(DASHBOARD_TAGS, id, fields.tags);
    if (fields.teamIds !== undefined) {
      await db().deleteFrom("dashboard_teams").where("dashboard_id", "=", id).execute();
      await insertDashboardTeams(id, fields.teamIds);
    }
  });
}

export async function deleteDashboard(id: string): Promise<void> {
  await transaction(async () => {
    await db().deleteFrom("panels").where("dashboard_id", "=", id).execute();
    await db().deleteFrom("dashboard_pins").where("dashboard_id", "=", id).execute();
    await db().deleteFrom("dashboard_teams").where("dashboard_id", "=", id).execute();
    await db().deleteFrom("dashboard_versions").where("dashboard_id", "=", id).execute();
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

export async function addPanel(id: string, dashboardId: string, spec: BlockSpec, pos?: PanelPosition): Promise<Panel> {
  const p = pos ?? DEFAULT_PANEL_POSITION;
  await db()
    .insertInto("panels")
    .values({ id, dashboard_id: dashboardId, chart_spec: JSON.stringify(spec), x: p.x, y: p.y, w: p.w, h: p.h })
    .execute();
  return { id, dashboardId, spec, ...p };
}

export async function getPanelDashboardId(id: string): Promise<string | null> {
  const row = await db().selectFrom("panels").select("dashboard_id").where("id", "=", id).executeTakeFirst();
  return row?.dashboard_id ?? null;
}

export async function updatePanel(id: string, fields: UpdatePanelFields): Promise<void> {
  await transaction(async () => {
    await lockKeys(`panel:${id}`);
    const row = await db().selectFrom("panels").selectAll().where("id", "=", id).executeTakeFirst();
    if (!row) return;
    const cur = rowToPanel(row);
    await db()
      .updateTable("panels")
      .set({
        chart_spec: JSON.stringify(fields.spec ?? cur.spec),
        x: fields.x ?? cur.x,
        y: fields.y ?? cur.y,
        w: fields.w ?? cur.w,
        h: fields.h ?? cur.h,
      })
      .where("id", "=", id)
      .execute();
  });
}

export async function deletePanel(id: string): Promise<void> {
  await db().deleteFrom("panels").where("id", "=", id).execute();
}

export async function updatePanelLayout(dashboardId: string, items: PanelLayoutItem[]): Promise<void> {
  await transaction(async () => {
    for (const it of items) {
      await db()
        .updateTable("panels")
        .set({ x: it.x, y: it.y, w: it.w, h: it.h })
        .where("id", "=", it.id)
        .where("dashboard_id", "=", dashboardId)
        .execute();
    }
  });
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

export async function restoreDashboardVersion(dashboardId: string, versionId: number): Promise<boolean> {
  return transaction(async () => {
    await lockKeys(`dashboard:${dashboardId}`);
    const version = await getDashboardVersion(dashboardId, versionId);
    if (!version) return false;
    const { snapshot } = version;
    const existing = await getDashboard(dashboardId);
    if (!existing) return false;
    const panelIds = snapshot.panels.map(() => v7());
    const options: DashboardOptions = { ...existing.options, rows: rowsFromExport(snapshot, panelIds) };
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
    return true;
  });
}

export async function importDashboard(input: ImportDashboardInput): Promise<Dashboard> {
  const id = v7();
  await transaction(async () => {
    const panelIds = input.panels.map(() => v7());
    const rows = rowsFromExport(input, panelIds);
    await db()
      .insertInto("dashboards")
      .values({
        id,
        name: input.name,
        refresh_seconds: input.refreshSeconds ?? null,
        owner_id: input.ownerId,
        shared: input.shared === false ? 0 : 1,
        options: JSON.stringify({ ...input.options, ...(rows.length > 0 && { rows }) }),
        variables: JSON.stringify(input.variables),
      })
      .execute();
    await setTags(DASHBOARD_TAGS, id, input.tags ?? []);
    await insertDashboardTeams(id, input.teamIds ?? []);
    await insertPanels(id, input.panels, panelIds);
  });
  return (await getDashboard(id))!;
}
