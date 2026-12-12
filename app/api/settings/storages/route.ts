import { ok, fail } from "@/lib/api";
import { permission } from "@/lib/auth/permission";
import { addStorage, listStorages, summarizeStorage } from "@/lib/data-storage/store";
import { storageInputSchema } from "@/lib/schemas/storage";

export async function GET() {
  try {
    await permission.admin();
    return ok((await listStorages()).map(summarizeStorage));
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  try {
    await permission.admin();
    const body = storageInputSchema.parse(await req.json());
    return ok(summarizeStorage(await addStorage(body)));
  } catch (e) {
    return fail(e);
  }
}
