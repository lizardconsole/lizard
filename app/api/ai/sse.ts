// Shared request/response plumbing for the two AI routes (./query, ./chart).
// Both do the same three things — authenticate and parse a JSON body, drive a
// planning-then-executing async generator, stream its events as SSE — and
// both had their own near-identical copy of all of it.
import { z } from "zod";
import { fail } from "@/lib/api";
import type { AiStreamEvent, QueryRequest } from "@/lib/types";
import { runGuardedQuery } from "@/lib/execute";
import { requireUser, requireAllReadable, AuthError } from "@/lib/auth/session";
import { logAiError } from "@/lib/logger";

export function errorMessage(e: unknown): string {
  if (e instanceof AuthError) return e.message;
  return e instanceof Error ? e.message : String(e);
}

// Only the four fields the guard actually executes on. Narrower than
// QueryRequest on purpose: both callers pass a richer object (a query plan
// with its explanation, or a full ChartSpec), and the fields beyond these —
// cacheSeconds in particular — are the panel's own settings rather than
// anything this preview run should honour.
type ExecutablePlan = Pick<QueryRequest, "target" | "connections" | "sql" | "dialect">;

/**
 * Runs a settled plan through the guard and yields its result.
 *
 * A failure here is an `error` event on a stream that already delivered the
 * plan, not a failed request: the plan is still useful without a result —
 * the SQL preview and the panel editor can show it and let the user fix the
 * query — so it must reach the client either way.
 */
export async function* executePlan(
  plan: ExecutablePlan,
  actorId: string,
  signal: AbortSignal,
): AsyncGenerator<AiStreamEvent<never>> {
  yield { type: "phase", phase: "executing" };
  try {
    await requireAllReadable(plan.connections);
    const { target, connections, sql, dialect } = plan;
    const result = await runGuardedQuery({ target, connections, sql, dialect }, { actor: actorId, signal });
    yield { type: "result", result };
  } catch (e) {
    logAiError(e);
    yield { type: "error", message: errorMessage(e) };
  }
}

/**
 * Authenticates the user and parses the request body against the schema,
 * checking that all scope connections are readable.
 */
export async function validateRequest<T extends { connections: string[] }>(
  req: Request,
  schema: z.ZodType<T>,
): Promise<{ user: { id: string }; body: T }> {
  const user = await requireUser();
  const body = schema.parse(await req.json());
  await requireAllReadable(body.connections);
  return { user, body };
}

/**
 * Wraps an async generator stream in a try-catch to log any thrown errors
 * and yield a final error event instead of crashing the stream.
 */
export async function* guardStream<T>(
  stream: AsyncGenerator<T>,
): AsyncGenerator<T | { type: "error"; message: string }> {
  try {
    for await (const event of stream) {
      yield event;
    }
  } catch (e) {
    logAiError(e);
    yield { type: "error", message: errorMessage(e) };
  }
}
