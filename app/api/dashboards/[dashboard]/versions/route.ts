import { z } from "zod";
import { createParams, handler } from "@/lib/handler";
import { listDashboardVersions } from "@/lib/metadata/dashboard";
import { getUserById } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";
import { formatUtcInZone, requestTimezone } from "@/lib/timezone";

const getRouteParams = createParams({ dashboard: z.string() });

export const GET = handler(getRouteParams, async function GET(_req, { dashboard }) {
  await permission.dashboard(dashboard, "edit");
  const timezone = await requestTimezone();
  return await Promise.all(
    (await listDashboardVersions(dashboard)).map(async (v) => {
      const creator = v.createdBy ? await getUserById(v.createdBy) : null;
      return {
        id: v.id,
        name: v.snapshot.name,
        createdAt: formatUtcInZone(v.createdAt, timezone),
        createdByName: creator?.name ?? creator?.email ?? null,
        panelCount: v.snapshot.panels.length,
      };
    }),
  );
});
