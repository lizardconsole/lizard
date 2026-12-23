import type { DataStorage } from "@/lib/types";
import { abort, createBody, handler } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { firstStorageFile } from "@/app/api/database/duckdb/storage/helpers";
import { normalizeLocation } from "@/lib/data-storage/location";
import { canTestLocation } from "@/lib/data-storage/location-rules";
import { getStorage } from "@/lib/data-storage/store";
import { storageTestSchema } from "@/lib/schemas/storage";
import { v7 } from "@/lib/uuid";

const getBody = createBody(storageTestSchema);

export const POST = handler(getBody, async function POST(req, { id, ...input }) {
  await permission.admin();
  const saved = id ? await getStorage(id) : null;
  const keepSecret = saved && saved.provider === input.provider;
  const storage: DataStorage = {
    id: `test-${v7()}`,
    name: input.name,
    label: input.label || null,
    provider: input.provider,
    location: normalizeLocation(input.provider, input.location),
    options: input.options,
    secret: keepSecret ? { ...saved.secret, ...Object.fromEntries(Object.entries(input.secret).filter(([, v]) => v)) } : input.secret,
    createdAt: new Date().toISOString(),
  };
  if (!canTestLocation(storage.provider, storage.location)) {
    abort.badRequest("Testing needs a location that names a bucket or container");
  }
  return { file: await firstStorageFile(storage, req.signal) };
});
