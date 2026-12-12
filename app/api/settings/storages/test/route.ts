import type { DataStorage } from "@/lib/types";
import { ok, fail } from "@/lib/api";
import { permission } from "@/lib/auth/permission";
import { listStorageFiles } from "@/lib/data-storage/duckdb";
import { normalizeLocation } from "@/lib/data-storage/location";
import { getStorage } from "@/lib/data-storage/store";
import { storageTestSchema } from "@/lib/schemas/storage";
import { v7 } from "@/lib/uuid";

export async function POST(req: Request) {
  try {
    await permission.admin();
    const { id, ...input } = storageTestSchema.parse(await req.json());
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
    return ok({ files: await listStorageFiles(storage, req.signal) });
  } catch (e) {
    return fail(e);
  }
}
