import { handler } from "@/lib/handler";
import { listDashboardTags } from "@/lib/metadata/dashboard";
import { permission } from "@/lib/auth/permission";

export const GET = handler(async function GET() {
  await permission();
  return await listDashboardTags();
});
