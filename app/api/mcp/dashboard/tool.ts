import type { McpServer } from "@modelcontextprotocol/server";
import type { User } from "@/lib/auth/store";
import { z } from "zod";
import { QUERY_BATCH_MAX_SIZE } from "@/config";
import { optional } from "@/lib/zod";
import { blockViewSchema } from "@/lib/schemas/block-spec";
import { queryDialectSchema, variableNameSchema } from "@/lib/schemas/dashboard";
import { DASHBOARD_GRID_COLUMNS, MAX_PANEL_HEIGHT, MIN_PANEL_HEIGHT } from "@/lib/dashboard-layout";
import { DASHBOARD_SORTS } from "@/lib/types";
import { toToolResult } from "../tool-result";
import {
  addOrUpdatePanels,
  createDashboard,
  getDashboard,
  getPanels,
  listDashboards,
  removeSavedPanels,
  runSavedPanels,
  updateDashboard,
} from "./actions";

const dashboardId = z.string().min(1);
const name = z.string().min(1);
const tags = z.array(z.string().min(1));
const refreshSeconds = z.number().int().min(0).describe("0 turns it off");
const showDatetime = z.boolean().describe("Date range picker, fills ${_from} and ${_to}");
const panelIds = z.array(z.uuid()).min(1).describe("All from one dashboard");
const connections = z.array(z.string().min(1)).min(1).describe("Names or ids. More than one uses DuckDB SQL");
const sql = z.string().min(1).describe("Read-only");
const dialect = queryDialectSchema.describe("Only for mongo shell syntax");
const view = z.discriminatedUnion("kind", blockViewSchema.options.map((o) => o.strict()) as unknown as typeof blockViewSchema.options);

const variableBase = { name: variableNameSchema, label: z.string() };

const optionQuery = {
  connections,
  sql,
  dialect: optional(dialect),
  valueField: optional(z.string()),
  labelField: optional(z.string()),
};

const optionSource = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("static"), options: z.array(z.object({ label: z.string(), value: z.string().min(1) })) }),
  z.object({ kind: z.literal("query"), ...optionQuery }),
]);

const variableSchema = z.discriminatedUnion("type", [
  z.object({ ...variableBase, type: z.enum(["text", "number", "date", "datetime"]), value: z.string().default("") }),
  z.object({ ...variableBase, type: z.enum(["daterange", "datetimerange"]), from: z.string(), to: z.string() }),
  z.object({ ...variableBase, type: z.literal("select"), source: optionSource, value: z.string().default("") }),
  z.object({ ...variableBase, type: z.literal("multiselect"), source: optionSource, values: z.array(z.string()).default([]) }),
  z.object({
    ...variableBase,
    type: z.literal("autocomplete"),
    ...optionQuery,
    descriptionField: optional(z.string()),
    limit: optional(z.number().int().min(1).max(200)),
    value: z.string().default(""),
  }),
]);

const variables = z.array(variableSchema).describe("Filters to add or replace by name");

const rowSchema = z.strictObject({
  id: optional(z.string().min(1).describe("Leave out to add")),
  title: optional(z.string().min(1)),
  y: optional(z.number().int().min(0).describe("The header is 1 high")),
});

const rows = z.array(rowSchema).min(1).describe("Sections. Each holds the panels below it, up to the next one");

const panelSchema = z.strictObject({
  id: optional(z.uuid().describe("Leave out to add")),
  title: optional(z.string()),
  connections: optional(connections),
  sql: optional(sql),
  dialect: optional(dialect),
  view: optional(view.describe("Fields are result column names")),
  cacheSeconds: optional(z.number().min(0).max(3600)),
  x: optional(z.number().int().min(0)),
  y: optional(z.number().int().min(0)),
  w: optional(z.number().int().min(1).max(DASHBOARD_GRID_COLUMNS)),
  h: optional(z.number().int().min(MIN_PANEL_HEIGHT).max(MAX_PANEL_HEIGHT).describe("8 is normal")),
});

const panels = z
  .array(panelSchema)
  .min(1)
  .describe(
    `${DASHBOARD_GRID_COLUMNS} column grid. A new panel needs title, connections, sql and view, and goes last without x and y. Save 1 or 2 at a time`,
  );

const listParams = z.strictObject({
  q: optional(z.string()),
  tags: optional(tags),
  owner: optional(z.string().min(1).describe("Id")),
  audience: optional(z.string().min(1).describe("public, private or a team id")),
  connections: optional(z.array(z.string().min(1)).min(1).describe("Uses any of these")),
  pinned: optional(z.boolean()),
  sort: optional(z.enum(DASHBOARD_SORTS)),
  page: optional(z.number().int().min(1)),
});

const getParams = z.strictObject({ dashboard: dashboardId });

const getPanelsParams = z.strictObject({ panels: panelIds });

const createParams = z.strictObject({
  name,
  tags: optional(tags),
  refreshSeconds: optional(refreshSeconds),
  showDatetime: optional(showDatetime),
});

const updateParams = z.strictObject({
  dashboard: dashboardId,
  name: optional(name),
  tags: optional(tags),
  refreshSeconds: optional(refreshSeconds),
  showDatetime: optional(showDatetime),
  variables: optional(variables),
  removeVariables: optional(z.array(z.string().min(1)).describe("Names")),
  rows: optional(rows),
  removeRows: optional(z.array(z.string().min(1)).describe("Ids. Their panels stay")),
});

const savePanelsParams = z.strictObject({
  dashboard: dashboardId,
  panels: panels.refine(
    (items) => {
      const ids = items.flatMap((p) => p.id ?? []);
      return new Set(ids).size === ids.length;
    },
    { message: "Panel ids must be unique" },
  ),
});

const runPanelsParams = z.strictObject({
  panels: z.array(z.uuid()).min(1).max(QUERY_BATCH_MAX_SIZE).describe("All from one dashboard"),
});

const removePanelsParams = z.strictObject({ panels: panelIds });

export type RowInput = z.infer<typeof rowSchema>;
export type PanelInput = z.infer<typeof panelSchema>;
export type VariableInput = z.infer<typeof variableSchema>;
export type ListParams = z.infer<typeof listParams>;
export type GetParams = z.infer<typeof getParams>;
export type GetPanelsParams = z.infer<typeof getPanelsParams>;
export type CreateParams = z.infer<typeof createParams>;
export type UpdateParams = z.infer<typeof updateParams>;
export type SavePanelsParams = z.infer<typeof savePanelsParams>;
export type RunPanelsParams = z.infer<typeof runPanelsParams>;
export type RemovePanelsParams = z.infer<typeof removePanelsParams>;

function registerReadTools(server: McpServer, user: User): void {
  server.registerTool(
    "list-dashboards",
    {
      title: "List dashboards",
      description: "Find dashboards",
      inputSchema: listParams,
      annotations: { readOnlyHint: true },
    },
    (params, ctx) => toToolResult(() => listDashboards(params, { user, signal: ctx.mcpReq.signal })),
  );

  server.registerTool(
    "get-dashboard",
    {
      title: "Get dashboard",
      description: "Settings, filters, sections and panels, without SQL",
      inputSchema: getParams,
      annotations: { readOnlyHint: true },
    },
    (params, ctx) => toToolResult(() => getDashboard(params, { user, signal: ctx.mcpReq.signal })),
  );

  server.registerTool(
    "run-panels",
    {
      title: "Run panels",
      description: "A few rows or the error of each saved panel",
      inputSchema: runPanelsParams,
      annotations: { readOnlyHint: true },
    },
    (params, ctx) => toToolResult(() => runSavedPanels(params, { user, signal: ctx.mcpReq.signal })),
  );
}

function registerEditTools(server: McpServer, user: User): void {
  server.registerTool(
    "get-panels",
    {
      title: "Get panels",
      description: "Panels with their SQL and view",
      inputSchema: getPanelsParams,
      annotations: { readOnlyHint: true },
    },
    (params, ctx) => toToolResult(() => getPanels(params, { user, signal: ctx.mcpReq.signal })),
  );

  server.registerTool(
    "create-dashboard",
    {
      title: "Create dashboard",
      description: "Starts empty, fill it with save-panels",
      inputSchema: createParams,
      annotations: { destructiveHint: false },
    },
    (params, ctx) => toToolResult(() => createDashboard(params, { user, signal: ctx.mcpReq.signal })),
  );

  server.registerTool(
    "update-dashboard",
    {
      title: "Update dashboard",
      description: "Settings, filters and sections. Send only what changes",
      inputSchema: updateParams,
    },
    (params, ctx) => toToolResult(() => updateDashboard(params, { user, signal: ctx.mcpReq.signal })),
  );

  server.registerTool(
    "save-panels",
    {
      title: "Save panels",
      description:
        "Add or change panels, sending only what changes. SQL isn't run, so test it with query first. Filters: status = ${status | quote}, created_at >= ${_from}",
      inputSchema: savePanelsParams,
    },
    (params, ctx) => toToolResult(() => addOrUpdatePanels(params, { user, signal: ctx.mcpReq.signal })),
  );

  server.registerTool(
    "remove-panels",
    {
      title: "Remove panels",
      description: "Remove panels",
      inputSchema: removePanelsParams,
      annotations: { destructiveHint: true },
    },
    (params, ctx) => toToolResult(() => removeSavedPanels(params, { user, signal: ctx.mcpReq.signal })),
  );
}

export function registerDashboardTools(server: McpServer, user: User): void {
  registerReadTools(server, user);
  if (user.app?.role === "reader") return;
  registerEditTools(server, user);
}
