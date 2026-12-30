import { z } from "zod";
import { createBody, handler } from "@/lib/handler";
import { sse } from "@/lib/sse";
import { runGuardedQueryBatch, type BatchQuerySpec } from "@/lib/execute";
import { actorOf } from "@/lib/auth/actor";
import { permission } from "@/lib/auth/permission";
import { QUERY_BATCH_MAX_SIZE } from "@/config";
import { queryDialectSchema } from "@/lib/schemas/dashboard";

const querySchema = z.object({
  id: z.string().min(1),
  target: z.enum(["single", "federated"]),
  connections: z.array(z.string()).min(1),
  sql: z.string().min(1),
  dialect: queryDialectSchema,
  cacheSeconds: z.number().min(0).max(3600).optional(),
});

const getBody = createBody(
  z.object({
    queries: z.array(querySchema).min(1).max(QUERY_BATCH_MAX_SIZE),
  }),
);

export const POST = handler(getBody, async function POST(req, body) {
  const connections = [...new Set(body.queries.flatMap((q) => q.connections))];
  const user = await permission.connections(connections);
  const queries = body.queries.map(({ cacheSeconds, ...q }) => {
    const spec: BatchQuerySpec = { ...q };
    if (cacheSeconds !== undefined) spec.cacheSeconds = cacheSeconds;
    return spec;
  });
  return sse(runGuardedQueryBatch(queries, { actor: actorOf(user), signal: req.signal }));
});
