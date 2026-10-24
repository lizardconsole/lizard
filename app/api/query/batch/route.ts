import { z } from "zod";
import { fail } from "@/lib/api";
import { sse } from "@/lib/sse";
import { runGuardedQueryBatch, type BatchQuerySpec } from "@/lib/execute";
import { requireAllReadable } from "@/lib/auth/session";
import { QUERY_BATCH_MAX } from "@/config";
import { queryDialectSchema } from "@/lib/schemas/dashboard";

const querySchema = z.object({
  id: z.string().min(1),
  target: z.enum(["single", "federated"]),
  connections: z.array(z.string()).min(1),
  sql: z.string().min(1),
  dialect: queryDialectSchema,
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
    return sse(runGuardedQueryBatch(queries, { actor: user.id, signal: req.signal }));
  } catch (e) {
    return fail(e);
  }
}
