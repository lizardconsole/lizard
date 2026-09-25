import { handler } from "@/lib/api";
import { requireAdmin } from "@/lib/auth/session";
import { listTeamTags } from "@/lib/auth/store";

export const GET = handler(async () => {
  await requireAdmin();
  return listTeamTags();
});
