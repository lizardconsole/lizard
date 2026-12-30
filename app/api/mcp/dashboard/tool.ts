import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import type { AbortOptions } from "@/lib/types";
import { z } from "zod";
import { toolError } from "../tool-error";
import * as actions from "./actions";
import * as schemas from "./schemas";

type ActionRunner = (params: unknown, options: AbortOptions) => Promise<unknown>;

function action<Schema extends z.ZodType>(
  schema: Schema,
  run: (params: z.infer<Schema>, options: AbortOptions) => Promise<unknown>,
): ActionRunner {
  return async (params, options) => run(schema.parse(params), options);
}

const ACTIONS = {
  list: action(schemas.listParams, actions.list),
  connections: action(schemas.connectionsParams, actions.connections),
  get: action(schemas.getParams, actions.get),
  preview: action(schemas.previewParams, actions.preview),
  create: action(schemas.createParams, actions.create),
  update: action(schemas.updateParams, actions.update),
  "add-or-update-panel": action(schemas.panelsParams, actions.addOrUpdatePanel),
} satisfies Record<string, ActionRunner>;

type ActionName = keyof typeof ACTIONS;

const ACTION_NAMES = Object.keys(ACTIONS) as [ActionName, ...ActionName[]];

const DESCRIPTION = `Find, read, create and edit dashboards. Pick an action and send its params:
- list: q, tags, pinned, sort, page. Finds dashboards.
- connections: q. Lists the databases panels can query.
- get: dashboard. Returns its panels and filters, with their SQL if you can edit it.
- preview: connections, sql, dialect, dashboard, values. Runs a query and returns up to ${schemas.SAMPLE_ROWS} rows.
- create: name, tags, refreshSeconds, showDatetime. Makes an empty private dashboard.
- update: dashboard, name, tags, refreshSeconds, showDatetime, variables. Changes only what you send.
- add-or-update-panel: dashboard, panels. Tests each query, saves the panels that work and returns an error for the others.
Build a dashboard step by step, 1 or 2 panels per call: people watch it live and may stop you to change direction.
In SQL, write filters without quotes around them: status = \${status | quote}, created_at >= \${_from}.`;

const inputSchema = z.object({
  action: z.enum(ACTION_NAMES),
  params: schemas.anyParams.default({}),
});

export function registerDashboardTool(server: McpServer): void {
  server.registerTool(
    "dashboard",
    { title: "Dashboards", description: DESCRIPTION, inputSchema },
    async ({ action: name, params }, ctx): Promise<CallToolResult> => {
      try {
        const result = await ACTIONS[name](params, { signal: ctx.mcpReq.signal });
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (e) {
        return { content: [{ type: "text", text: toolError(e) }], isError: true };
      }
    },
  );
}
