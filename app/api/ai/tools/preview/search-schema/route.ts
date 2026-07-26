// Lets you see exactly what the search_schema tool returns to the model —
// calls the same pure function (../../search-schema.ts) the AI agent's tool
// wrapper (../../search-schema.ts) does, so the output here is identical to
// what actually lands in the model's context. Requires login like every
// other route; this exposes real schema data.
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { getCatalog } from "@/lib/introspect/catalog";
import { searchSchema } from "@/app/api/ai/tools/search-schema";

const querySchema = z.object({
  queries: z.array(z.string()).min(1),
  connections: z.string().optional(),
});

export async function GET(req: Request) {
  try {
    await requireUser();
    const { searchParams } = new URL(req.url);
    // Repeat the param for multiple terms: ?query=users&query=customers.
    const { queries, connections } = querySchema.parse({
      queries: searchParams.getAll("query"),
      connections: searchParams.get("connections") ?? undefined,
    });
    const scope = connections
      ? connections
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;
    const catalog = await getCatalog({ scope });
    return ok({ result: searchSchema(catalog, queries, scope).split("\n") });
  } catch (e) {
    if (e instanceof z.ZodError) {
      return fail(new Error(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")));
    }
    return fail(e);
  }
}
