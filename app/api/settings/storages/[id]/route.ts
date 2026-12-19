import type { IdParams, ParamsProps } from "@/lib/types/route";
import { ok, fail } from "@/lib/api";
import { CrudError } from "@/lib/errors";
import { permission } from "@/lib/auth/permission";
import { deleteStorage, getStorage, summarizeStorage, updateStorage } from "@/lib/data-storage/store";
import { storagePatchSchema } from "@/lib/schemas/storage";

type Params = ParamsProps<IdParams>;

export async function GET(_req: Request, { params }: Params) {
  try {
    await permission.admin();
    const { id } = await params;
    const storage = await getStorage(id);
    if (!storage) throw new CrudError("Storage not found", 404);
    return ok(summarizeStorage(storage));
  } catch (e) {
    return fail(e);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  try {
    await permission.admin();
    const { id } = await params;
    const body = storagePatchSchema.parse(await req.json());
    return ok(summarizeStorage(await updateStorage(id, body)));
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  try {
    await permission.admin();
    const { id } = await params;
    await deleteStorage(id);
    return ok({ deleted: true });
  } catch (e) {
    return fail(e);
  }
}
