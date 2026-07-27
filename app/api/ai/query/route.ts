import { z } from "zod";
import { fail } from "@/lib/api";
import { planQuery } from "@/app/api/ai";
import type { AiQueryEvent } from "@/lib/types";
import { runGuardedQuery } from "@/lib/execute";
import { requireUser, requireAllReadable, AuthError } from "@/lib/auth/session";

const bodySchema = z.object({
  question: z.string().min(1),
  connections: z.array(z.string()).optional(),
  autoDetectRelations: z.boolean().optional(),
});

// Covers the full tool-loop (several sequential LLM calls) plus the guarded
// query execution that follows it. Next only accepts a literal here — route
// segment config is read statically, so it can't come from @/config.
export const maxDuration = 120;

// Planning + execution as one async-generator pipeline, yielding SSE events
// (AiQueryEvent, shared verbatim with the client — see lib/types/ai.ts) as
// they happen: which tables the AI is reading, the SQL it lands on, then the
// result. `yield*` on planQuery both forwards its progress events and
// captures its return value (the finished plan) in one step.
async function* runQuery(
  body: z.infer<typeof bodySchema>,
  userEmail: string,
  signal: AbortSignal,
): AsyncGenerator<AiQueryEvent> {
  const plan = yield* planQuery(body.question, body.connections, body.autoDetectRelations, signal);
  yield { type: "phase", phase: "executing" };
  try {
    await requireAllReadable(plan.connections);
    const result = await runGuardedQuery(
      { target: plan.target, connections: plan.connections, sql: plan.sql, dialect: plan.dialect },
      userEmail,
      signal,
    );
    yield { type: "result", result };
  } catch (e) {
    yield { type: "error", message: e instanceof AuthError ? e.message : e instanceof Error ? e.message : String(e) };
  }
}

export async function POST(req: Request) {
  let user;
  let body;
  try {
    user = await requireUser();
    body = bodySchema.parse(await req.json());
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
      const send = (e: AiQueryEvent) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));
        } catch {
          /* client already gone */
        }
      };
      try {
        for await (const event of runQuery(body, user.email, req.signal)) send(event);
      } catch (e) {
        send({ type: "error", message: e instanceof Error ? e.message : String(e) });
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
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
