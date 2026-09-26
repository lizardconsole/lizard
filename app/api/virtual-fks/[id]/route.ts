import { z } from "zod";
import { ok } from "@/lib/api";
import { handler, createBody, createParams, type RouteContext } from "@/lib/handler";
import { deleteVirtualFk, updateVirtualFk, getVirtualFk } from "@/lib/metadata/store";
import { requireConnectionAccess } from "@/lib/auth/session";
import { vfkSchema } from "../schema";
import { requireBothEnds } from "../access";

const getBody = createBody(vfkSchema);
const getRouteParams = createParams({ id: z.string() });

export const PUT = handler.schema(getBody, getRouteParams, async function PUT(_req, body, { id }) {
  const existing = getVirtualFk(id);
  if (existing) {
    await requireBothEnds(existing);
    await requireConnectionAccess(existing.fromConnection, "write");
  }
  await requireBothEnds(body);
  await requireConnectionAccess(body.fromConnection, "write");
  return ok(updateVirtualFk(id, body));
});

export const DELETE = handler(async function DELETE(_req, ctx: RouteContext<{ id: string }>) {
  const { id } = await ctx.params;
  const existing = getVirtualFk(id);
  if (existing) {
    await requireBothEnds(existing);
    await requireConnectionAccess(existing.fromConnection, "write");
  }
  deleteVirtualFk(id);
  return { deleted: true };
});
