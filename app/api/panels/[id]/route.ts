import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { deletePanel, updatePanel } from "@/lib/metadata/store";
import { blockSpecSchema } from "@/lib/schemas/block-spec";
import { requireEditor, requireAllReadable } from "@/lib/auth/session";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Params) {
  try {
    await requireEditor();
    const { id } = await params;
    // Validated rather than cast: this writes straight into stored panel
    // JSON, so an unchecked body could persist a spec no renderer understands.
    const body = z
      .object({
        spec: blockSpecSchema.optional(),
        x: z.number().optional(),
        y: z.number().optional(),
        w: z.number().optional(),
        h: z.number().optional(),
      })
      .parse(await req.json());
    if (body.spec) await requireAllReadable(body.spec.query.connections);
    updatePanel(id, body);
    return ok({ updated: true });
  } catch (e) {
    // Same as the create route: a rejected spec is a bad request, and naming
    // the field beats a bare 500.
    if (e instanceof z.ZodError) {
      return fail(new Error(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")));
    }
    return fail(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  try {
    await requireEditor();
    const { id } = await params;
    deletePanel(id);
    return ok({ deleted: true });
  } catch (e) {
    return fail(e);
  }
}
