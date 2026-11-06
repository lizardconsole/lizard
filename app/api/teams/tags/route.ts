import { handler } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { listTeamTags } from "@/lib/auth/store";

export const GET = handler(async function GET() {
  await permission.admin();
  return await listTeamTags();
});
