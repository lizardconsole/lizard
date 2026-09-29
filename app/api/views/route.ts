import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { createSearchParams } from "@/lib/handler";
import { listSavedViews, addSavedView } from "@/lib/metadata/store";
import { requireUser, requireConnectionAccess } from "@/lib/auth/session";
import { savedViewConfigSchema } from "@/lib/schemas/saved-view";

const getQuery = createSearchParams({
  connectionId: z.string().optional(),
  schema: z.string().optional(),
  table: z.string().optional(),
});

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const query = getQuery(req);
    if (!query.connectionId || !query.schema || !query.table) {
      return fail(new Error("connectionId, schema and table are required"));
    }
    await requireConnectionAccess(query.connectionId, "read");
    return ok(await listSavedViews(user.id, query.connectionId, query.schema, query.table));
  } catch (e) {
    return fail(e);
  }
}

const postSchema = z.object({
  connectionId: z.string().min(1),
  schema: z.string().min(1),
  table: z.string().min(1),
  name: z.string().min(1).max(120),
  shared: z.boolean().default(true),
  config: savedViewConfigSchema,
});

export async function POST(req: Request) {
  try {
    const b = postSchema.parse(await req.json());
    const user = await requireUser();
    await requireConnectionAccess(b.connectionId, b.config.builtIn || b.shared ? "write" : "read");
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
  } catch (e) {
    return fail(e);
  }
}
