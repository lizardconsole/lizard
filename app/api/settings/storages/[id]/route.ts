import { z } from "zod";
import { abort, createBody, createParams, handler } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { deleteStorage, getStorage, summarizeStorage, updateStorage } from "@/lib/data-storage/store";
import { storagePatchSchema } from "@/lib/schemas/storage";

const getRouteParams = createParams({ id: z.string() });

export const GET = handler(getRouteParams, async function GET(_req, { id }) {
  await permission.admin();
  const storage = await getStorage(id);
  abort.assert(storage, "Storage not found");
  return summarizeStorage(storage);
});

const getBody = createBody(storagePatchSchema);

export const PATCH = handler(getBody, getRouteParams, async function PATCH(_req, body, { id }) {
  await permission.admin();
  return summarizeStorage(await updateStorage(id, body));
});

export const DELETE = handler(getRouteParams, async function DELETE(_req, { id }) {
  await permission.admin();
  await deleteStorage(id);
  return { deleted: true };
});
