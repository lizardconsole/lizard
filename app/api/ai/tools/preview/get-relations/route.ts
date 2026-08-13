// Lets you see exactly what the get_relations tool returns to the model —
// calls the same pure function (../../get-relations.ts) the AI agent's tool
// wrapper (../../get-relations.ts) does, so the output here is identical to
// what actually lands in the model's context. Requires login like every
// other route; this exposes real schema/relationship data.
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { requireAllReadable } from "@/lib/auth/session";
import { getCatalog } from "@/lib/introspect/catalog";
import { getRelations } from "@/app/api/ai/tools/get-relations";

const querySchema = z.object({
  connections: z.array(z.string()).min(1),
  schema: z.string().min(1),
  table: z.string().min(1),
});

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    // Repeatable, like the other previews' ?query=: ?connection=a&connection=b
    // scopes getCatalog to both, but the lookup itself — like the real
    // get_relations tool — only ever targets one connection, the first. A
    // relation whose OTHER side is a connection outside this scope still
    // shows up, just displayed by id instead of name (its config was never
    // fetched).
    const { connections, schema, table } = querySchema.parse({
      connections: searchParams.getAll("connection"),
      schema: searchParams.get("schema") ?? "",
      table: searchParams.get("table") ?? "",
    });
    // Caller-supplied connections returning real schema detail — authorize
    // before introspecting, not just "is anyone logged in".
    await requireAllReadable(connections);
    const catalog = await getCatalog({ scope: connections });
    return ok({ result: getRelations(catalog, connections[0], schema, table).split("\n") });
  } catch (e) {
    if (e instanceof z.ZodError) {
      return fail(new Error(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")));
    }
    return fail(e);
  }
}
