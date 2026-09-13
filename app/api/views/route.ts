import { z } from "zod";
import { ok, fail, createSearchParams } from "@/lib/api";
import { listSavedViews, addSavedView } from "@/lib/metadata/store";
import { requireUser, requireConnectionAccess } from "@/lib/auth/session";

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
    return ok(listSavedViews(user.id, query.connectionId, query.schema, query.table));
  } catch (e) {
    return fail(e);
  }
}

export const configSchema = z.object({
  filterSet: z.unknown().optional(),
  sort: z.string().optional(),
  sortDir: z.enum(["asc", "desc"]).optional(),
  search: z.string().optional(),
  columnVisibility: z.record(z.string(), z.boolean()).optional(),
  viewType: z.enum(["table", "kanban", "gallery", "calendar", "tree"]).optional(),
  groupBy: z.string().nullable().optional(),
  refreshMs: z.number().optional(),
  builtIn: z.boolean().optional(),
  hidden: z.boolean().optional(),
  maxInlineViews: z.number().int().min(1).optional(),
});

const postSchema = z.object({
  connectionId: z.string().min(1),
  schema: z.string().min(1),
  table: z.string().min(1),
  name: z.string().min(1).max(120),
  shared: z.boolean().default(true),
  config: configSchema,
});

export async function POST(req: Request) {
  try {
    const b = postSchema.parse(await req.json());
    const user = await requireUser();
    await requireConnectionAccess(b.connectionId, b.config.builtIn || b.shared ? "write" : "read");
    const created = addSavedView({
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
