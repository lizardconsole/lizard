import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { deleteVirtualFk, updateVirtualFk, listVirtualFks } from "@/lib/metadata/store";
import { requireEditor } from "@/lib/auth/session";
import { vfkSchema, zodMessage } from "../schema";
import { requireBothEnds } from "../access";

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireEditor();
    const { id } = await params;
    const body = vfkSchema.parse(await req.json());
    // Both the existing relationship and the one it's being repointed at:
    // checking only the new ends would let someone edit an FK they can't see,
    // and checking only the old ones would let them aim it anywhere.
    const existing = listVirtualFks().find((v) => v.id === id);
    if (existing) await requireBothEnds(existing);
    await requireBothEnds(body);
    return ok(updateVirtualFk(id, body));
  } catch (e) {
    if (e instanceof z.ZodError) return fail(zodMessage(e));
    return fail(e);
  }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireEditor();
    const { id } = await params;
    const existing = listVirtualFks().find((v) => v.id === id);
    if (existing) await requireBothEnds(existing);
    deleteVirtualFk(id);
    return ok({ deleted: true });
  } catch (e) {
    return fail(e);
  }
}
