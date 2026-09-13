import { ok, fail } from "@/lib/api";
import { deleteVirtualFk, updateVirtualFk, getVirtualFk } from "@/lib/metadata/store";
import { requireConnectionAccess } from "@/lib/auth/session";
import { vfkSchema } from "../schema";
import { requireBothEnds } from "../access";

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const body = vfkSchema.parse(await req.json());
    const existing = getVirtualFk(id);
    if (existing) {
      await requireBothEnds(existing);
      await requireConnectionAccess(existing.fromConnection, "write");
    }
    await requireBothEnds(body);
    await requireConnectionAccess(body.fromConnection, "write");
    return ok(updateVirtualFk(id, body));
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const existing = getVirtualFk(id);
    if (existing) {
      await requireBothEnds(existing);
      await requireConnectionAccess(existing.fromConnection, "write");
    }
    deleteVirtualFk(id);
    return ok({ deleted: true });
  } catch (e) {
    return fail(e);
  }
}
