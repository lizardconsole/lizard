// Lets you see exactly what the describe_table tool returns to the model —
// calls the same pure function (../../describe-table.ts) the AI agent's tool
// wrapper (../../describe-table.ts) does, so the output here is identical
// to what actually lands in the model's context. Requires login like every
// other route; this exposes real schema data.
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
    const { connection: connections, schema, table } = getQuery(new URL(req.url));
    // The connections are caller-supplied and this returns real schema
    // detail, so being logged in isn't enough — authorize before introspecting.
    await requireAllReadable(connections);
    const catalog = await getCatalog({ scope: connections });
    return ok({ result: describeTable(catalog, [{ connection: connections[0], schema, table }]).split("\n") });
  } catch (e) {
    return fail(e);
  }
}
