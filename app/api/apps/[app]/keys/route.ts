import { z } from "zod";
import { ok } from "@/lib/api";
import { createAppKey } from "@/lib/auth/apps";
import { createBody, createParams, handler } from "@/lib/handler";
import { logAudit } from "@/lib/metadata/audit";
import { APP_KEY_EXPIRY_DAYS } from "@/lib/types/app";
import { requireOwnApp } from "../../access";

const getRouteParams = createParams({ app: z.string() });

const getBody = createBody(z.object({ name: z.string().trim().min(1).max(100), expiresInDays: z.literal(APP_KEY_EXPIRY_DAYS) }));

export const POST = handler(getBody, getRouteParams, async function POST(_req, body, { app: id }) {
  const { user, app } = await requireOwnApp(id);
  const created = await createAppKey(id, body.name, body.expiresInDays);
  logAudit({ actor: user.id, action: "app_key_created", sql: `${app.name}: ${body.name}` });
  return ok(created, { status: 201 });
});
