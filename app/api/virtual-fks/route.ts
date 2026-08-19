import { ok, fail } from "@/lib/api";
import { addVirtualFk, listVirtualFks } from "@/lib/metadata/store";
import { requireUser, requireEditor } from "@/lib/auth/session";
import { readableConnectionIds } from "@/lib/auth/store";
import { vfkSchema } from "./schema";
import { requireBothEnds, bothEndsReadable } from "./access";

export async function GET() {
  try {
    const user = await requireUser();
    return ok(listVirtualFks().filter(bothEndsReadable(readableConnectionIds(user))));
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  try {
    await requireEditor();
    const body = vfkSchema.parse(await req.json());
    await requireBothEnds(body);
    return ok(addVirtualFk(body), { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
