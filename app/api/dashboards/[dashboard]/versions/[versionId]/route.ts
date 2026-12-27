import { z } from "zod";
import { abort, createParams, handler } from "@/lib/handler";
import { getDashboardVersion } from "@/lib/metadata/dashboard";
import { permission } from "@/lib/auth/permission";

const getRouteParams = createParams({ dashboard: z.string(), versionId: z.coerce.number().int() });

export const GET = handler(getRouteParams, async function GET(_req, { dashboard, versionId }) {
  await permission.dashboard(dashboard, "edit");
  const version = await getDashboardVersion(dashboard, versionId);
  abort.assert(version, "Version not found");
  return version.snapshot;
});
