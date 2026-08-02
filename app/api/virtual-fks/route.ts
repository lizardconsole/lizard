import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { addVirtualFk, listVirtualFks } from "@/lib/metadata/store";
import { requireUser, requireEditor } from "@/lib/auth/session";
import { vfkSchema, zodMessage } from "./schema";

export async function GET() {
  try {
    await requireUser();
    return ok(listVirtualFks());
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  try {
    await requireEditor();
    const body = vfkSchema.parse(await req.json());
    return ok(addVirtualFk(body), { status: 201 });
  } catch (e) {
    if (e instanceof z.ZodError) return fail(zodMessage(e));
    return fail(e);
  }
}
