import type { McpServer } from "@modelcontextprotocol/server";
import type { User } from "@/lib/auth/store";
import { z } from "zod";
import { optional } from "@/lib/zod";
import { toToolResult } from "../tool-result";
import { getDBML, listConnections } from "./actions";

const connectionsParams = z.strictObject({ q: optional(z.string()) });

const dbmlParams = z.strictObject({
  connections: z.array(z.string().min(1)).min(1).describe("Names or ids"),
  keywords: z.array(z.string().min(1)).describe("Empty for every table. If that is too large for your context, narrow it down with words fuzzy matched on table names, columns and comments"),
});

export type ConnectionsParams = z.infer<typeof connectionsParams>;
export type DBMLParams = z.infer<typeof dbmlParams>;

export function registerCatalogTools(server: McpServer, user: User): void {
  server.registerTool(
    "list-connections",
    {
      title: "List connections",
      description: "Database connections as CSV",
      inputSchema: connectionsParams,
      annotations: { readOnlyHint: true },
    },
    (params, ctx) => toToolResult(listConnections(params, { user, signal: ctx.mcpReq.signal }), { serialize: "csv" }),
  );

  server.registerTool(
    "get-dbml",
    {
      title: "Get DBML",
      description: "Tables with their columns and relationships",
      inputSchema: dbmlParams,
      annotations: { readOnlyHint: true },
    },
    (params, ctx) => toToolResult(getDBML(params, { user, signal: ctx.mcpReq.signal })),
  );
}
