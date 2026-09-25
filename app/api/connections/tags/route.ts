import { handler } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { listConnectionTags } from "@/lib/metadata/store";

export const GET = handler(async () => {
  await requireUser();
  return listConnectionTags();
});
