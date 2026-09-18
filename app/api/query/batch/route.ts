import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { runGuardedQueryBatch, type BatchQuerySpec } from "@/lib/execute";
import { requireAllReadable } from "@/lib/auth/session";
import { QUERY_BATCH_MAX } from "@/config";

const querySchema = z.object({
  id: z.string().min(1),
  target: z.enum(["single", "federated"]),
  connections: z.array(z.string()).min(1),
  sql: z.string().min(1),
  dialect: z.enum(["postgres", "mysql", "duckdb"]),
  cacheSeconds: z.number().min(0).max(3600).optional(),
});

const bodySchema = z.object({
  queries: z.array(querySchema).min(1).max(QUERY_BATCH_MAX),
});

export async function POST(req: Request) {
  try {
    const body = bodySchema.parse(await req.json());
    const connections = [...new Set(body.queries.flatMap((q) => q.connections))];
    const user = await requireAllReadable(connections);
    const queries = body.queries.map(({ cacheSeconds, ...q }) => {
      const spec: BatchQuerySpec = { ...q };
      if (cacheSeconds !== undefined) spec.cacheSeconds = cacheSeconds;
      return spec;
    });
    const results = await runGuardedQueryBatch(queries, { actor: user.id, signal: req.signal });
    return ok({ results });
  } catch (e) {
    return fail(e);
  }
}
