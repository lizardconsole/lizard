import type { User } from "@/lib/auth/store";
import { z } from "zod";
import { getApp } from "@/lib/auth/apps";
import { permission } from "@/lib/auth/permission";
import { abort } from "@/lib/handler";
import { APP_MAX_CONNECTIONS, type AppDetail } from "@/lib/types/app";

export const appSchema = z.object({
  name: z.string().trim().min(1).max(100),
  role: z.enum(["reader", "editor", "manager"]),
  connections: z.array(z.string().min(1)).min(1).max(APP_MAX_CONNECTIONS),
});

interface AppContext {
  user: User;
  app: AppDetail;
}

export async function requireVisibleApp(id: string): Promise<AppContext> {
  const user = await permission("session");
  const app = await getApp(id);
  abort.assert(app, "App not found");
  if (app.owner.id !== user.id && !user.isAdmin) abort.notFound("App not found");
  return { user, app };
}

export async function requireOwnApp(id: string): Promise<AppContext> {
  const context = await requireVisibleApp(id);
  if (context.app.owner.id !== context.user.id) abort.forbidden("Only the app's owner can change it or create keys");
  return context;
}
