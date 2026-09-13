import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { bulkInsertRows } from "@/app/api/data/crud";
import { requireConnectionAccess } from "@/lib/auth/session";

type Params = {
  params: Promise<{ connection: string; table: string }>;
};

const bodySchema = z.object({
  rows: z.array(z.record(z.string(), z.unknown())).min(1),
});

export async function POST(req: Request, { params }: Params) {
  try {
    const { connection, table } = await params;
    const user = await requireConnectionAccess(connection, "write");
    const url = new URL(req.url);
    const schema = url.searchParams.get("schema") ?? undefined;
    const { rows } = bodySchema.parse(await req.json());
    const result = await bulkInsertRows(connection, schema, table, rows, { signal: req.signal, actor: user.id });
    return ok(result);
  } catch (e) {
    return fail(e);
  }
}
