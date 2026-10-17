import { z } from "zod";
import { handler, createBody, createSearchParams } from "@/lib/handler";
import { requireUser } from "@/lib/auth/session";
import { CrudError } from "@/lib/errors";
import { cacheStore } from "@/lib/cache";
import { CLIENT_CACHE_MAX_BYTES } from "@/config";

const keyQuery = createSearchParams({
  key: z
    .string()
    .min(1)
    .max(200)
    .regex(/^[A-Za-z0-9._:-]+$/, "letters, digits, dots, colons, underscores and hyphens"),
});

const putBody = createBody(z.object({ value: z.unknown() }));

function entryPath(userId: string, key: string): string {
  return `client/${userId}/${encodeURIComponent(key)}.json`;
}

export const GET = handler.schema(keyQuery, async function GET(_req, { key }) {
  const user = await requireUser();
  const file = await cacheStore().persistentDisk.get(entryPath(user.id, key));
  return { value: file ? JSON.parse(await file.text()) : null };
});

export const PUT = handler.schema(keyQuery, putBody, async function PUT(_req, { key }, { value }) {
  const user = await requireUser();
  const json = JSON.stringify(value ?? null);
  if (Buffer.byteLength(json) > CLIENT_CACHE_MAX_BYTES) throw new CrudError("Cached value is too large", 413);
  await cacheStore().persistentDisk.put(entryPath(user.id, key), json, { type: "application/json" });
  return { stored: true };
});

export const DELETE = handler.schema(keyQuery, async function DELETE(_req, { key }) {
  const user = await requireUser();
  const disk = cacheStore().persistentDisk;
  const path = entryPath(user.id, key);
  if (await disk.exists(path)) await disk.delete(path);
  return { deleted: true };
});
