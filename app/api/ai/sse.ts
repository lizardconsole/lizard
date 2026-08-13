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

function errorMessage(e: unknown): string {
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
    const result = await runGuardedQuery({ target, connections, sql, dialect }, actorId, signal);
    yield { type: "result", result };
  } catch (e) {
    logAiError(e);
    yield { type: "error", message: errorMessage(e) };
  }
}

/**
 * Authenticates, parses `body` against `schema`, then streams `run`'s events
 * as SSE. A body/auth failure is a plain JSON error response (nothing has
 * been streamed yet); anything thrown once streaming is under way arrives as
 * a final `error` event instead, since the status line is long gone.
 */
export async function aiSseRoute<TBody extends { connections: string[] }, TPlan>(
  req: Request,
  schema: z.ZodType<TBody>,
  run: (body: TBody, actorId: string, signal: AbortSignal) => AsyncGenerator<AiStreamEvent<TPlan>>,
): Promise<Response> {
  let user;
  let body: TBody;
  try {
    user = await requireUser();
    body = schema.parse(await req.json());
    // Before any planning: the planner introspects these connections and
    // feeds their schema to a third-party model provider, so authorizing
    // only at execute time (executePlan) disclosed the schema of connections
    // the caller can't read — and did it off-site. TBody is constrained so a
    // future AI route can't quietly skip this.
    await requireAllReadable(body.connections);
  } catch (e) {
    if (e instanceof z.ZodError) {
      return fail(new Error(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")));
    }
    return fail(e);
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      // A client-initiated Stop closes the connection, which is exactly what
      // trips req.signal — by the time these fire the stream's consumer is
      // already gone, so enqueue/close on it are expected to fail; swallow
      // that instead of surfacing an unhandled rejection for a Stop click.
      const send = (e: AiStreamEvent<TPlan>) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));
        } catch {
          /* client already gone */
        }
      };
      try {
        for await (const event of run(body, user.id, req.signal)) send(event);
      } catch (e) {
        logAiError(e);
        send({ type: "error", message: errorMessage(e) });
      } finally {
        send({ type: "done" });
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      // Without this nginx buffers the whole response and every progress
      // event lands at once, when the answer does — the trace UI exists to
      // show the planning agent working, and buffering makes it look like
      // nothing happened for a minute and then everything did.
      "X-Accel-Buffering": "no",
    },
  });
}
