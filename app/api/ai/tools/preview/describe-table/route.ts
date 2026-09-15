import { z } from "zod";
import { ok, fail, createSearchParams } from "@/lib/api";
import { requireAllReadable } from "@/lib/auth/session";
import { getCatalog } from "@/lib/introspect/catalog";
import { describeTable } from "@/app/api/ai/tools/describe-table";

const getQuery = createSearchParams({
  connection: z.array(z.string()).min(1),
  schema: z.string().min(1),
  table: z.string().min(1),
});

export async function GET(req: Request) {
  try {
    const { connection: connections, schema, table } = getQuery(req);
    await requireAllReadable(connections);
    const catalog = await getCatalog({ scope: connections });
    return ok({ result: describeTable(catalog, [{ connection: connections[0] ?? "", schema, table }]).split("\n") });
  } catch (e) {
    return fail(e);
  }
}
