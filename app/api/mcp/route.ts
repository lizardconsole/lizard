import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { permission } from "@/lib/auth/permission";
import { APP_SLUG } from "@/lib/brand";
import { handler } from "@/lib/handler";
import { version } from "@/package.json";
import { registerDashboardTool } from "./dashboard/tool";

const mcp = createMcpHandler(() => {
  const server = new McpServer({ name: APP_SLUG, version });
  registerDashboardTool(server);
  return server;
});

const serve = handler(async function serve(req) {
  await permission("app");
  return await mcp.fetch(req);
});

export { serve as GET, serve as POST, serve as DELETE };
