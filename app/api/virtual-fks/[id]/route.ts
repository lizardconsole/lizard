import { ok, fail } from "@/lib/api";
import { deleteVirtualFk, updateVirtualFk, getVirtualFk } from "@/lib/metadata/store";
import { requireConnectionAccess } from "@/lib/auth/session";
import { vfkSchema } from "../schema";
import { requireBothEnds } from "../access";

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const body = vfkSchema.parse(await req.json());
    // Both the existing relationship and the one it's being repointed at:
    // checking only the new ends would let someone edit an FK they can't see,
    // and checking only the old ones would let them aim it anywhere. Write
    // is required on the "from" side of both, since that's what's actually
    // being repointed (requireBothEnds only asserts read).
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
