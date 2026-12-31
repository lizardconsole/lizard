import type { User } from "@/lib/auth/store";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { permission } from "@/lib/auth/permission";
import { APP_SLUG } from "@/lib/brand";
import { handler } from "@/lib/handler";
import { version } from "@/package.json";
import { registerCatalogTools } from "./catalog/tool";
import { registerDashboardTools } from "./dashboard/tool";
import { registerQueryTool } from "./query/tool";

const INSTRUCTIONS =
  "Find tables with get-dbml and test the SQL with query before saving a panel. Read an existing dashboard before changing it.";

function createServer(user: User): McpServer {
  const server = new McpServer({ name: APP_SLUG, version }, { instructions: INSTRUCTIONS });
  registerCatalogTools(server, user);
  registerQueryTool(server, user);
  registerDashboardTools(server, user);
  return server;
}

const serve = handler(async function serve(req) {
  const user = await permission.app.signIn();
  return await createMcpHandler(() => createServer(user)).fetch(req);
});

export { serve as GET, serve as POST, serve as DELETE };
