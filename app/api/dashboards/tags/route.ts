import { handler } from "@/lib/handler";
import { listDashboardTags } from "@/lib/metadata/store";
import { requireUser } from "@/lib/auth/session";

export const GET = handler(async function GET() {
  await requireUser();
  return await listDashboardTags();
});
