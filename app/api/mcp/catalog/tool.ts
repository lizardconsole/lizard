import type { McpServer } from "@modelcontextprotocol/server";
import type { User } from "@/lib/auth/store";
import Papa from "papaparse";
import { z } from "zod";
import { PAGE_MAX_SIZE } from "@/config";
import { assertScopeIntrospectable } from "@/app/api/ai/catalog-text";
import { searchTableOrColumn } from "@/app/api/ai/tools/search-table-or-column";
import { getCatalog } from "@/lib/introspect/catalog";
import { schema2prompt } from "@/lib/introspect/dbml";
import { listConnectionOptions } from "@/lib/metadata/connection";
import { optional } from "@/lib/zod";
import { requireConnections } from "../access";
import { toToolResult, type ActionContext } from "../tool-result";

const DESCRIPTION = "List connections as CSV, or get matching tables and their relationships as DBML";

const connectionsParams = z.strictObject({ q: optional(z.string()) });

const dbmlParams = z.strictObject({
  connections: z.array(z.string().min(1)).min(1).describe("Connection names or ids"),
  keywords: z.array(z.string().min(1)).min(1).describe("Fuzzy matched with table names, column names and comments"),
});

const inputSchema = z.object({
  request: z.discriminatedUnion("action", [
    z.strictObject({ action: z.literal("list-connections"), params: connectionsParams.default({}) }),
    z.strictObject({ action: z.literal("get-dbml"), params: dbmlParams }),
  ]),
});

async function listConnections({ q }: z.infer<typeof connectionsParams>, { user }: ActionContext) {
  const { rows, total } = await listConnectionOptions({ user, q, tags: [], limit: PAGE_MAX_SIZE });
  const csv = Papa.unparse(rows, { columns: ["id", "name", "label", "engine"], newline: "\n" });
  if (total <= rows.length) return csv;
  return `${csv}\n\nShowing ${rows.length} of ${total}. Send q to narrow the list.`;
}

async function getDBML({ connections: names, keywords }: z.infer<typeof dbmlParams>, { user, signal }: ActionContext) {
  const scope = (await requireConnections(user, names)).map((c) => c.name);
  const catalog = await getCatalog({ scope, signal });
  assertScopeIntrospectable(catalog, scope);
  const { text } = await searchTableOrColumn(catalog, keywords, scope, undefined, Infinity);
  return schema2prompt(text);
}

export function registerCatalogTool(server: McpServer, user: User): void {
  server.registerTool("catalog", { title: "Catalog", description: DESCRIPTION, inputSchema }, ({ request }, ctx) =>
    toToolResult(async () => {
      const context: ActionContext = { user, signal: ctx.mcpReq.signal };
      switch (request.action) {
        case "list-connections":
          return listConnections(request.params, context);
        case "get-dbml":
          return getDBML(request.params, context);
      }
    }),
  );
}
