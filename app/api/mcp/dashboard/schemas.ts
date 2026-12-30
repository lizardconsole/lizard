import { z } from "zod";
import { optional } from "@/lib/zod";
import { blockViewSchema } from "@/lib/schemas/block-spec";
import { dashboardVariablesSchema, queryDialectSchema } from "@/lib/schemas/dashboard";
import { DASHBOARD_GRID_COLUMNS, MAX_PANEL_HEIGHT, MIN_PANEL_HEIGHT } from "@/lib/dashboard-layout";
import { DASHBOARD_SORTS } from "@/lib/types";

const dashboardId = z.string().min(1).describe("Dashboard id");
const name = z.string().min(1).describe("Dashboard name");
const tags = z.array(z.string().min(1));
const refreshSeconds = z.number().int().min(0).describe("Auto-refresh interval in seconds, 0 turns it off");
const showDatetime = z.boolean().describe("Show the date range picker, which fills ${_from} and ${_to} in panel SQL");
const variables = dashboardVariablesSchema.describe("Filters, used in SQL as ${name}. Replaces the whole list, so send every filter");
const connections = z.array(z.string().min(1)).min(1).describe("Connection names or ids. With more than one, the SQL runs in DuckDB");
const sql = z.string().min(1).describe("One read-only query");
const dialect = queryDialectSchema.describe("Worked out from the connections. Send mongo to use MongoDB shell syntax instead of SQL");

const panelSchema = z.strictObject({
  id: optional(z.uuid().describe("Updates the panel with this id. Without an id, or with a new one, adds a panel")),
  title: optional(z.string()),
  connections: optional(connections),
  sql: optional(sql),
  dialect: optional(dialect),
  view: optional(blockViewSchema.describe("How to draw the result. Fields are result column names")),
  cacheSeconds: optional(z.number().min(0).max(3600)),
  x: optional(z.number().int().min(0).describe("Left column, from 0")),
  y: optional(z.number().int().min(0).describe("Top grid row, from 0")),
  w: optional(z.number().int().min(1).max(DASHBOARD_GRID_COLUMNS).describe("Width in columns")),
  h: optional(z.number().int().min(MIN_PANEL_HEIGHT).max(MAX_PANEL_HEIGHT).describe("Height in grid rows, 8 is normal")),
});

const panels = z
  .array(panelSchema)
  .min(1)
  .describe(
    `The dashboard is a ${DASHBOARD_GRID_COLUMNS} column grid, arrange panels with x, y, w and h. A new panel needs title, connections, sql and view, and goes last without x and y. Add 1 or 2 per call. For an existing one, send its id and what changes. SQL isn't run on save, so test it with the query tool first`,
  );

export type PanelInput = z.infer<typeof panelSchema>;

export const listParams = z.strictObject({
  q: optional(z.string()),
  tags: optional(tags),
  owner: optional(z.string().min(1).describe("Owner id")),
  audience: optional(z.string().min(1).describe("public, private or a team id")),
  connections: optional(z.array(z.string().min(1)).min(1).describe("Dashboards using any of these connections")),
  pinned: optional(z.boolean()),
  sort: optional(z.enum(DASHBOARD_SORTS)),
  page: optional(z.number().int().min(1)),
});

export const getParams = z.strictObject({ dashboard: dashboardId });

export const createParams = z.strictObject({
  name,
  tags: optional(tags),
  refreshSeconds: optional(refreshSeconds),
  showDatetime: optional(showDatetime),
});

export const updateParams = z.strictObject({
  dashboard: dashboardId,
  name: optional(name),
  tags: optional(tags),
  refreshSeconds: optional(refreshSeconds),
  showDatetime: optional(showDatetime),
  variables: optional(variables),
});

export const panelsParams = z.strictObject({
  dashboard: dashboardId,
  panels: panels.refine(
    (items) => {
      const ids = items.flatMap((p) => p.id ?? []);
      return new Set(ids).size === ids.length;
    },
    { message: "Panel ids must be unique" },
  ),
});

export const inputSchema = z.object({
  request: z.discriminatedUnion("action", [
    z.strictObject({ action: z.literal("list"), params: listParams.default({}) }),
    z.strictObject({ action: z.literal("get"), params: getParams }),
    z.strictObject({ action: z.literal("create"), params: createParams }),
    z.strictObject({ action: z.literal("update"), params: updateParams }),
    z.strictObject({ action: z.literal("save-panels"), params: panelsParams }),
  ]),
});
