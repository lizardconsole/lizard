import { handler } from "@/lib/handler";
import { listDashboardOwnersFor } from "@/lib/metadata/dashboard";
import { permission } from "@/lib/auth/permission";

export const GET = handler(async function GET() {
  const user = await permission();
  return await listDashboardOwnersFor(user);
});
