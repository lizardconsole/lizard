import { z } from "zod";
import { fail } from "@/lib/api";
import { CrudError } from "@/lib/errors";
import { sse } from "@/lib/sse";
import { AuthError, canAccessDashboard, filterReadablePanels } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";
import { getDashboard } from "@/lib/metadata/dashboard";
import { guardStream } from "../sse";
import { analyzeDashboardIndexes } from "./analyze";

const bodySchema = z.object({
  dashboardId: z.string().min(1),
});

export const maxDuration = 300;

export async function POST(req: Request) {
  try {
    const user = await permission();
    const { dashboardId } = bodySchema.parse(await req.json());
    const dashboard = await getDashboard(dashboardId);
    if (!dashboard) return fail(new CrudError("Dashboard not found", 404));
    if (!(await canAccessDashboard(user, dashboard))) throw new AuthError("You do not have access to this dashboard", 403);
    const readable = await filterReadablePanels(user, dashboard);
    return sse(guardStream(analyzeDashboardIndexes(readable, user, req.signal)));
  } catch (e) {
    return fail(e);
  }
}
