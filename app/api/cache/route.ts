import { z } from "zod";
import { handler, createBody, createSearchParams } from "@/lib/handler";
import { requireUser } from "@/lib/auth/session";
import { CrudError } from "@/lib/errors";
import { cache } from "@/lib/cache";
import { CLIENT_CACHE_MAX_BYTES } from "@/config";

const keyQuery = createSearchParams({
  key: z
    .string()
    .min(1)
    .max(200)
    .regex(/^[A-Za-z0-9._:-]+$/, "letters, digits, dots, colons, underscores and hyphens"),
});

const putBody = createBody(z.object({ value: z.unknown() }));

function entryKey(userId: string, key: string): string {
  return `client:${userId}:${key}`;
}

export const GET = handler.schema(keyQuery, async function GET(_req, { key }) {
  const user = await requireUser();
  const value = await cache.get(entryKey(user.id, key));
  return { value: value ?? null };
});

export const PUT = handler.schema(keyQuery, putBody, async function PUT(_req, { key }, { value }) {
  const user = await requireUser();
  const json = JSON.stringify(value ?? null);
  if (Buffer.byteLength(json) > CLIENT_CACHE_MAX_BYTES) throw new CrudError("Cached value is too large", 413);
  await cache.set(entryKey(user.id, key), value ?? null);
  return { stored: true };
});

export const DELETE = handler.schema(keyQuery, async function DELETE(_req, { key }) {
  const user = await requireUser();
  await cache.delete(entryKey(user.id, key));
  return { deleted: true };
});
