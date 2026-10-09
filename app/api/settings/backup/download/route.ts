import { handler } from "@/lib/handler";
import { requireBackupAdmin } from "../access";

export const POST = handler(async function POST() {
  await requireBackupAdmin();
  return {};
});
