import { z } from "zod";
import { ok } from "@/lib/api";
import { createApp, listAppsFor } from "@/lib/auth/apps";
import { permission } from "@/lib/auth/permission";
import { createBody, createSearchParams, handler } from "@/lib/handler";
import { logAudit } from "@/lib/metadata/audit";
import { appSchema } from "./access";

const getQuery = createSearchParams({ owner: z.string().min(1).optional() });

export const GET = handler(getQuery, async function GET(_req, { owner }) {
  return listAppsFor(await permission("session"), { ownerId: owner });
});

const getBody = createBody(appSchema);

export const POST = handler(getBody, async function POST(_req, body) {
  const user = await permission.app(body.role);
  await permission.connections(body.connections);
  const id = await createApp(user.id, body);
  logAudit({ actor: user.id, action: "app_created", sql: body.name, connections: body.connections });
  return ok({ id }, { status: 201 });
});
