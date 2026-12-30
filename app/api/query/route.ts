import { z } from "zod";
import { createBody, handler } from "@/lib/handler";
import { runGuardedQuery } from "@/lib/execute";
import { actorOf } from "@/lib/auth/actor";
import { permission } from "@/lib/auth/permission";
import type { QueryRequest } from "@/lib/types";
import { queryDialectSchema } from "@/lib/schemas/dashboard";

const getBody = createBody(
  z.object({
    target: z.enum(["single", "federated"]),
    connections: z.array(z.string()).min(1),
    sql: z.string().min(1),
    dialect: queryDialectSchema,
    cacheSeconds: z.number().min(0).max(3600).optional(),
    maxRows: z.number().int().min(1).optional(),
  }),
);

export const POST = handler(getBody, async function POST(req, { cacheSeconds, maxRows, ...body }) {
  const user = await permission.connections(body.connections);
  const request: QueryRequest = { ...body };
  if (cacheSeconds !== undefined) request.cacheSeconds = cacheSeconds;
  if (maxRows !== undefined) request.maxRows = maxRows;
  return await runGuardedQuery(request, { actor: actorOf(user), signal: req.signal });
});
