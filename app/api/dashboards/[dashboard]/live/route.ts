import type { AbortOptions, DashboardLiveMessage } from "@/lib/types";
import { z } from "zod";
import { createParams, handler } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { lockedPanelIds } from "@/lib/auth/session";
import { dashboardBus } from "@/lib/dashboard-bus";
import { logger } from "@/lib/logger";
import { sse } from "@/lib/sse";

async function* dashboardMessages(id: string, { signal }: AbortOptions): AsyncGenerator<DashboardLiveMessage> {
  try {
    for await (const event of dashboardBus.of(id, { signal })) {
      const user = await permission.dashboard(id);
      if (event.type === "dashboard") yield event;
      if (event.type === "panel") {
        const locked = await lockedPanelIds(
          user,
          event.panels.map(({ view, connections }) => ({ id: view.id, connections })),
        );
        yield { type: "panel", panels: event.panels.map((p) => p.view), removed: event.removed, lockedPanelIds: locked };
      }
    }
  } catch (err) {
    logger.debug({ err, dashboard: id }, "dashboard live stream ended");
  }
}

const getRouteParams = createParams({ dashboard: z.string() });

export const GET = handler(getRouteParams, async function GET(req, { dashboard }) {
  await permission.dashboard(dashboard);
  return sse(dashboardMessages(dashboard, { signal: req.signal }));
});
