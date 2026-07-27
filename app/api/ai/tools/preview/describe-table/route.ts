// Lets you see exactly what the describe_table tool returns to the model —
// calls the same pure function (../../describe-table.ts) the AI agent's tool
// wrapper (../../describe-table.ts) does, so the output here is identical
// to what actually lands in the model's context. Requires login like every
// other route; this exposes real schema data.
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { getCatalog } from "@/lib/introspect/catalog";
import { describeTable } from "@/app/api/ai/tools/describe-table";

const querySchema = z.object({
  connections: z.array(z.string()).min(1),
  schema: z.string().min(1),
  table: z.string().min(1),
});

export async function GET(req: Request) {
  try {
    await requireUser();
    const { searchParams } = new URL(req.url);
    // Repeatable, like the other previews' ?query=: ?connection=a&connection=b
    // scopes getCatalog to both, but the lookup itself — like the real
    // describe_table tool — only ever targets one connection, the first.
    const { connections, schema, table } = querySchema.parse({
      connections: searchParams.getAll("connection"),
      schema: searchParams.get("schema") ?? "",
      table: searchParams.get("table") ?? "",
    });
    const catalog = await getCatalog({ scope: connections });
    return ok({ result: describeTable(catalog, connections[0], schema, table).split("\n") });
  } catch (e) {
    if (e instanceof z.ZodError) {
      return fail(new Error(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")));
    }
    return fail(e);
  }
}
