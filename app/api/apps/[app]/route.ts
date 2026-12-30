import { z } from "zod";
import { deleteApp, updateApp } from "@/lib/auth/apps";
import { permission } from "@/lib/auth/permission";
import { createBody, createParams, handler } from "@/lib/handler";
import { logAudit } from "@/lib/metadata/audit";
import { appSchema, requireOwnApp, requireVisibleApp } from "../access";

const getRouteParams = createParams({ app: z.string() });

export const GET = handler(getRouteParams, async function GET(_req, { app: id }) {
  const { app } = await requireVisibleApp(id);
  return app;
});

const getBody = createBody(appSchema);

export const PATCH = handler(getBody, getRouteParams, async function PATCH(_req, body, { app: id }) {
  const { user, app } = await requireOwnApp(id);
  if (body.role !== app.role) await permission.app(body.role);
  await permission.connections(body.connections.filter((c) => !app.connections.includes(c)));
  await updateApp(id, body);
  logAudit({ actor: user.id, action: "app_edited", sql: body.name, connections: body.connections });
  return { saved: true };
});

export const DELETE = handler(getRouteParams, async function DELETE(_req, { app: id }) {
  const { user, app } = await requireVisibleApp(id);
  await deleteApp(id);
  logAudit({ actor: user.id, action: "app_deleted", sql: app.name });
  return { deleted: true };
});
