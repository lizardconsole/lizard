import type { IdParams, ParamsProps } from "@/lib/types/route";
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { deleteExploreView, updateExploreView } from "@/lib/metadata/explore-views";
import { blockSpecSchema } from "@/lib/schemas/block-spec";
import { requireAllReadable, requireUser } from "@/lib/auth/session";
import { assertViewOwner, findVisibleView } from "../visible-view";

type Params = ParamsProps<IdParams>;

const patchSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  shared: z.boolean().optional(),
  tags: z.array(z.string()).optional(),
  spec: blockSpecSchema.optional(),
});

export async function GET(_req: Request, { params }: Params) {
  try {
    const user = await requireUser();
    const view = await findVisibleView(user, (await params).id);
    await requireAllReadable(view.spec.query.connections);
    return ok(view);
  } catch (e) {
    return fail(e);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  try {
    const user = await requireUser();
    const view = await findVisibleView(user, (await params).id);
    assertViewOwner(user, view);
    const body = patchSchema.parse(await req.json());
    if (body.spec) await requireAllReadable(body.spec.query.connections);
    return ok(await updateExploreView(view, body, user.id));
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  try {
    const user = await requireUser();
    const view = await findVisibleView(user, (await params).id);
    assertViewOwner(user, view);
    await deleteExploreView(view.id);
    return ok({ deleted: true });
  } catch (e) {
    return fail(e);
  }
}
