import { createBody, handler } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { addStorage, listStorages, summarizeStorage } from "@/lib/data-storage/store";
import { storageInputSchema } from "@/lib/schemas/storage";

export const GET = handler(async function GET() {
  await permission.admin();
  return (await listStorages()).map(summarizeStorage);
});

const getBody = createBody(storageInputSchema);

export const POST = handler(getBody, async function POST(_req, body) {
  await permission.admin();
  return summarizeStorage(await addStorage(body));
});
