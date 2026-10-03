import { handler } from "@/lib/handler";
import { requireAdmin } from "@/lib/auth/session";
import { listTeamTags } from "@/lib/auth/store";

export const GET = handler(async function GET() {
  await requireAdmin();
  return await listTeamTags();
});
