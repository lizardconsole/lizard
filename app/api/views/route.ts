import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { listSavedViews, addSavedView } from "@/lib/metadata/store";
import { requireUser, requireEditor, requireConnectionAccess } from "@/lib/auth/session";

// Saved views (Phase 8.3): named filter/sort/columns/view-type per table.
// Lizard-side only. A view is visible if shared or owned by the requester.
export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const url = new URL(req.url);
    const connectionId = url.searchParams.get("connectionId") ?? "";
    const schema = url.searchParams.get("schema") ?? "";
    const table = url.searchParams.get("table") ?? "";
    if (!connectionId || !schema || !table) {
      return fail(new Error("connectionId, schema and table are required"));
    }
    // A view carries saved filter values and column lists for its table, so
    // it's only readable by someone who can read that connection.
    await requireConnectionAccess(connectionId, "read");
    return ok(listSavedViews(user.id, connectionId, schema, table));
  } catch (e) {
    return fail(e);
  }
}

// Exported for app/api/views/[id]/route.ts's PATCH — it only ever wants to
// merge a subset of keys (hidden, maxInlineViews) into an existing row, so
// it validates against `.partial()` of this same shape.
export const configSchema = z.object({
  filterSet: z.unknown().optional(),
  sort: z.string().optional(),
  sortDir: z.enum(["asc", "desc"]).optional(),
  search: z.string().optional(),
  columnVisibility: z.record(z.string(), z.boolean()).optional(),
  viewType: z.enum(["table", "kanban", "gallery", "calendar", "tree"]).optional(),
  groupBy: z.string().nullable().optional(),
  refreshMs: z.number().optional(),
  // View-visibility system (see lib/types/views.ts's SavedViewConfig) —
  // reuses this same saved_views row/config mechanism for built-in view
  // hide/show overrides and one per-table settings row, not just real
  // user-created saved views.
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
    // A built-in-view override or the per-table settings row is shared,
    // table-wide configuration (like table_overrides) — any editor may
    // create/touch one, not just whoever gets there first. A real personal
    // saved view only needs to be logged in (it can be private to its owner).
    // `shared` is client-supplied, so it has to be part of that test: without
    // it, "only needs to be logged in" let a viewer POST shared:true and
    // publish a table-wide view to the whole org.
    const user = b.config.builtIn || b.shared ? await requireEditor() : await requireUser();
    await requireConnectionAccess(b.connectionId, "read");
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
    if (e instanceof z.ZodError) {
      return fail(new Error(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")));
    }
    return fail(e);
  }
}
