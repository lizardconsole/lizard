import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { runGuardedQuery } from "@/lib/execute";
import { requireAllReadable } from "@/lib/auth/session";
import type { QueryRequest } from "@/lib/types";
import { queryDialectSchema } from "@/lib/schemas/dashboard";

const querySchema = z.object({
  target: z.enum(["single", "federated"]),
  connections: z.array(z.string()).min(1),
  sql: z.string().min(1),
  dialect: queryDialectSchema,
  cacheSeconds: z.number().min(0).max(3600).optional(),
  maxRows: z.number().int().min(1).optional(),
});

export async function POST(req: Request) {
  try {
    const { cacheSeconds, maxRows, ...body } = querySchema.parse(await req.json());
    const user = await requireAllReadable(body.connections);
    const request: QueryRequest = { ...body };
    if (cacheSeconds !== undefined) request.cacheSeconds = cacheSeconds;
    if (maxRows !== undefined) request.maxRows = maxRows;
    const result = await runGuardedQuery(request, { actor: user.id, signal: req.signal });
    return ok(result);
  } catch (e) {
    return fail(e);
  }
}
