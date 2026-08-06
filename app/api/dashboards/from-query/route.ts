import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { addDashboard, addPanel, updateDashboard } from "@/lib/metadata/store";
import { blockSpecSchema } from "@/lib/schemas/block-spec";
import { requireEditor, requireAllReadable } from "@/lib/auth/session";
import { SAVED_RESULT_PANEL_HEIGHT, SAVED_RESULT_PANEL_WIDTH } from "@/config";

// Saving from Explore creates a one-panel dashboard, not a saved query. That
// is what makes a saved result open as something you read rather than a query
// you re-run — it inherits layout, variables, refresh, result caching,
// sharing, and pinning from dashboards, none of which a SavedQuery ever had.
//
// The panel is created wide and tall on purpose: a dashboard that exists to show
// one result should fill the grid, not sit in a quarter of it.
const bodySchema = z.object({
  name: z.string().min(1),
  spec: blockSpecSchema,
  shared: z.boolean().optional(),
  tags: z.array(z.string()).optional(),
  layout: z.enum(["grid", "solo"]).optional(),
});

export async function POST(req: Request) {
  try {
    const user = await requireEditor();
    const body = bodySchema.parse(await req.json());
    // The spec carries connection names straight from the client, so authorize
    // them before persisting anything that would later be executed.
    await requireAllReadable(body.spec.query.connections);

    const dashboard = addDashboard({
      name: body.name,
      ownerId: user.id,
      shared: body.shared,
      tags: body.tags,
    });
    // Solo by default: this is one saved result, so it gets the page rather
    // than a quarter of a grid. The save dialog lets that be overridden.
    // Adding a second panel promotes it either way.
    updateDashboard(dashboard.id, { options: { layout: body.layout ?? "solo" } });
    addPanel(dashboard.id, body.spec, {
      x: 0,
      y: 0,
      w: SAVED_RESULT_PANEL_WIDTH,
      h: SAVED_RESULT_PANEL_HEIGHT,
    });
    return ok({ id: dashboard.id }, { status: 201 });
  } catch (e) {
    if (e instanceof z.ZodError) {
      return fail(new Error(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")));
    }
    return fail(e);
  }
}
