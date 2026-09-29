import { handler } from "@/lib/handler";
import { requireUser } from "@/lib/auth/session";
import { listConnectionTags } from "@/lib/metadata/store";

export const GET = handler(async function GET() {
  await requireUser();
  return await listConnectionTags();
});
