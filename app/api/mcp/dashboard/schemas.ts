import { z } from "zod";
import { optional } from "@/lib/zod";
import { blockViewSchema } from "@/lib/schemas/block-spec";
import { dashboardVariablesSchema, queryDialectSchema, variableValuesSchema } from "@/lib/schemas/dashboard";
import { DASHBOARD_GRID_COLUMNS, MAX_PANEL_HEIGHT, MIN_PANEL_HEIGHT } from "@/lib/dashboard-layout";
import { DASHBOARD_SORTS } from "@/lib/types";

export const SAMPLE_ROWS = 5;

const dashboardId = z.string().min(1).describe("Dashboard id");
const name = z.string().min(1).describe("Dashboard name");
const tags = z.array(z.string().min(1)).describe("Tags. For list, only dashboards with these tags");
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
  w: optional(z.number().int().min(1).max(DASHBOARD_GRID_COLUMNS).describe(`Width in columns, out of ${DASHBOARD_GRID_COLUMNS}`)),
  h: optional(z.number().int().min(MIN_PANEL_HEIGHT).max(MAX_PANEL_HEIGHT).describe("Height in grid rows, 8 is normal")),
});

const panels = z
  .array(panelSchema)
  .min(1)
  .describe("Send 1 or 2 at a time. A new panel needs title, connections, sql and view. For an existing one, send its id and what changes");

export type PanelInput = z.infer<typeof panelSchema>;

export const listParams = z.strictObject({
  q: optional(z.string()),
  tags: optional(tags),
  pinned: optional(z.boolean()),
  sort: optional(z.enum(DASHBOARD_SORTS)),
  page: optional(z.number().int().min(1)),
});

export const connectionsParams = z.strictObject({ q: optional(z.string()) });

export const getParams = z.strictObject({ dashboard: dashboardId });

export const previewParams = z.strictObject({
  connections,
  sql,
  dialect: optional(dialect),
  dashboard: optional(dashboardId),
  values: optional(variableValuesSchema),
});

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

export const anyParams = z.looseObject({
  dashboard: optional(dashboardId),
  q: optional(z.string().describe("Search text for list and connections")),
  page: optional(z.number().describe("Page of list, starting at 1")),
  pinned: optional(z.boolean().describe("For list, only pinned dashboards")),
  sort: optional(z.enum(DASHBOARD_SORTS)),
  name: optional(name),
  tags: optional(tags),
  refreshSeconds: optional(refreshSeconds),
  showDatetime: optional(showDatetime),
  variables: optional(variables),
  connections: optional(connections),
  sql: optional(sql.describe("Query for preview. Use LIMIT and OFFSET in it to see other rows")),
  dialect: optional(dialect),
  values: optional(z.looseObject({}).describe("Filter values by name for preview, when the SQL uses the dashboard's filters")),
  panels: optional(panels),
});
