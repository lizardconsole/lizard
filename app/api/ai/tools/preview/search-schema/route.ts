import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { requireAllReadable } from "@/lib/auth/session";
import { getCatalog } from "@/lib/introspect/catalog";
import { searchSchema } from "@/app/api/ai/tools/search-schema";

// `connections` is required — the tool it previews is always scoped to what
// the user picked, and so is this (see getCatalog).
const querySchema = z.object({
  queries: z.array(z.string()).min(1),
  connections: z.string().min(1),
});

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    // Repeat the param for multiple terms: ?query=users&query=customers.
    const { queries, connections } = querySchema.parse({
      queries: searchParams.getAll("query"),
      connections: searchParams.get("connections") ?? "",
    });
    const scope = connections
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (scope.length === 0) throw new Error("connections: at least one connection is required");
    // Caller-supplied scope returning real schema detail — authorize before
    // introspecting, not just "is anyone logged in".
    await requireAllReadable(scope);
    const catalog = await getCatalog({ scope });
    return ok({ result: searchSchema(catalog, queries, scope).split("\n") });
  } catch (e) {
    if (e instanceof z.ZodError) {
      return fail(new Error(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")));
    }
    return fail(e);
  }
}
