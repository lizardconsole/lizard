import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { addSavedQuery, listSavedQueries, listPinnedSavedQueryIds } from "@/lib/metadata/store";
import { requireUser } from "@/lib/auth/session";

const bodySchema = z.object({
  name: z.string().min(1),
  nlPrompt: z.string().nullable().default(null),
  target: z.enum(["single", "federated"]),
  connections: z.array(z.string()).min(1),
  sql: z.string().min(1),
  dialect: z.enum(["postgres", "mysql", "duckdb"]),
  shared: z.boolean().default(true),
  tags: z.array(z.string()).default([]),
});

export async function GET() {
  try {
    const user = await requireUser();
    const pinned = listPinnedSavedQueryIds(user.id);
    return ok(listSavedQueries(user.id).map((q) => ({ ...q, pinned: pinned.has(q.id) })));
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireUser();
    const body = bodySchema.parse(await req.json());
    return ok(addSavedQuery({ ...body, ownerId: user.id }), { status: 201 });
  } catch (e) {
    if (e instanceof z.ZodError) {
      return fail(new Error(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")));
    }
    return fail(e);
  }
}
