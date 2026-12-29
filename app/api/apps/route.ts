import { ok } from "@/lib/api";
import { createApp, listAppsFor } from "@/lib/auth/apps";
import { permission } from "@/lib/auth/permission";
import { createBody, handler } from "@/lib/handler";
import { logAudit } from "@/lib/metadata/audit";
import { appSchema } from "./access";

export const GET = handler(async function GET() {
  return listAppsFor(await permission("session"));
});

const getBody = createBody(appSchema);

export const POST = handler(getBody, async function POST(_req, body) {
  const user = await permission("session");
  await permission.connections(body.connections);
  const id = await createApp(user.id, body);
  logAudit({ actor: user.id, action: "app_created", sql: body.name, connections: body.connections });
  return ok({ id }, { status: 201 });
});
