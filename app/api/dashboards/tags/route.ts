import { handler } from "@/lib/api";
import { listDashboardTags } from "@/lib/metadata/store";
import { requireUser } from "@/lib/auth/session";

export const GET = handler(async () => {
  await requireUser();
  return listDashboardTags();
});
