import { z } from "zod";
import { deleteAppKey } from "@/lib/auth/apps";
import { abort, createParams, handler } from "@/lib/handler";
import { logAudit } from "@/lib/metadata/audit";
import { requireVisibleApp } from "../../../access";

const getRouteParams = createParams({ app: z.string(), key: z.string() });

export const DELETE = handler(getRouteParams, async function DELETE(_req, { app: id, key: keyId }) {
  const { user, app } = await requireVisibleApp(id);
  const key = app.keys.find((k) => k.id === keyId);
  abort.assert(key, "Key not found");
  await deleteAppKey(id, keyId);
  logAudit({ actor: user.id, action: "app_key_deleted", sql: `${app.name}: ${key.name}` });
  return { deleted: true };
});
