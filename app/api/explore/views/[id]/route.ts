import type { IdParams, ParamsProps } from "@/lib/types/route";
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { deleteExploreView, updateExploreView } from "@/lib/metadata/views";
import { blockSpecSchema } from "@/lib/schemas/block-spec";
import { permission } from "@/lib/auth/permission";
import { assertViewOwner, findVisibleView } from "../visible-view";

type Params = ParamsProps<IdParams>;

const patchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  shared: z.boolean().optional(),
  connections: z.array(z.string()).min(1).optional(),
  tags: z.array(z.string()).optional(),
  spec: blockSpecSchema.optional(),
});

export async function GET(_req: Request, { params }: Params) {
  try {
    const user = await permission();
    const view = await findVisibleView(user, (await params).id);
    await permission.connections(view.connections);
    return ok(view);
  } catch (e) {
    return fail(e);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  try {
    const user = await permission();
    const view = await findVisibleView(user, (await params).id);
    assertViewOwner(user, view);
    const body = patchSchema.parse(await req.json());
    if (body.connections || body.spec) await permission.connections(body.connections ?? view.connections);
    return ok(await updateExploreView(view, body, user.id));
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  try {
    const user = await permission();
    const view = await findVisibleView(user, (await params).id);
    assertViewOwner(user, view);
    await deleteExploreView(view.id);
    return ok({ deleted: true });
  } catch (e) {
    return fail(e);
  }
}
