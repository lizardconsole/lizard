import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { deleteVirtualFk, updateVirtualFk } from "@/lib/metadata/store";
import { requireEditor } from "@/lib/auth/session";
import { vfkSchema, zodMessage } from "../schema";

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireEditor();
    const { id } = await params;
    const body = vfkSchema.parse(await req.json());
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
    deleteVirtualFk(id);
    return ok({ deleted: true });
  } catch (e) {
    return fail(e);
  }
}
