import { z } from "zod";
import { ok } from "@/lib/api";
import { createBody, createSearchParams, handler } from "@/lib/handler";
import { listSavedViews, addSavedView } from "@/lib/metadata/store";
import { permission } from "@/lib/auth/permission";
import { savedViewConfigSchema } from "@/lib/schemas/saved-view";

const getQuery = createSearchParams({
  connectionId: z.string().min(1),
  schema: z.string().nullable().default(null),
  table: z.string().min(1),
});

export const GET = handler(getQuery, async function GET(_req, query) {
  const user = await permission();
  await permission.connection(query.connectionId, "read");
  return await listSavedViews(user.id, query.connectionId, query.schema, query.table);
});

const getBody = createBody(
  z.object({
    connectionId: z.string().min(1),
    schema: z.string().nullable().default(null),
    table: z.string().min(1),
    name: z.string().min(1).max(120),
    shared: z.boolean().default(true),
    config: savedViewConfigSchema,
  }),
);

export const POST = handler(getBody, async function POST(_req, b) {
  const user = await permission();
  if (b.config.builtIn) await permission.metadata(b.connectionId);
  else await permission.connection(b.connectionId, b.shared ? "write" : "read");
  const created = await addSavedView({
    ownerId: user.id,
    shared: b.shared,
    connectionId: b.connectionId,
    schema: b.schema,
    table: b.table,
    name: b.name,
    config: b.config,
  });
  return ok(created, { status: 201 });
});
