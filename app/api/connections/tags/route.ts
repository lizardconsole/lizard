import { handler } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { listConnectionTags } from "@/lib/metadata/store";

export const GET = handler(async function GET() {
  await permission();
  return await listConnectionTags();
});
