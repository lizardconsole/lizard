import { z } from "zod";
import { fail } from "@/lib/api";
import { planChart } from "@/app/api/ai";
import type { AiChartEvent } from "@/lib/types";
import { runGuardedQuery } from "@/lib/execute";
import { requireUser, requireAllReadable, AuthError } from "@/lib/auth/session";

const variableSchema = z.object({
  name: z.string(),
  label: z.string(),
  type: z.string(),
  value: z.string().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
});

const bodySchema = z.object({
  prompt: z.string().min(1),
  connections: z.array(z.string()).optional(),
  variables: z.array(variableSchema).optional(),
  autoDetectRelations: z.boolean().optional(),
});

// Covers the full tool-loop (several sequential LLM calls) plus the guarded
// query execution that follows it. Next only accepts a literal here — route
// segment config is read statically, so it can't come from @/config.
export const maxDuration = 120;

// Planning + preview execution as one async-generator pipeline yielding SSE
// events, exactly like /api/ai/query. This used to await the whole thing and
// return JSON, which meant the model could explore the schema for a minute
// behind a bare spinner; the agent was already emitting progress, it was just
// being discarded. `yield*` forwards planChart's events and captures the
// finished spec in one step.
async function* runChart(
  body: z.infer<typeof bodySchema>,
  actorId: string,
  signal: AbortSignal,
): AsyncGenerator<AiChartEvent> {
  const spec = yield* planChart(
    body.prompt,
    body.connections,
    body.variables as any,
    body.autoDetectRelations ?? false,
    signal,
  );
  yield { type: "phase", phase: "executing" };
  try {
    await requireAllReadable(spec.connections);
    const result = await runGuardedQuery(
      { target: spec.target, connections: spec.connections, sql: spec.sql, dialect: spec.dialect },
      actorId,
      signal,
    );
    yield { type: "result", result };
  } catch (e) {
    // The spec is still useful without a result — the panel editor can show it
    // and let the user fix the SQL — so this is an error event on a stream that
    // already delivered the plan, not a failed request.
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
      // A client-initiated Stop closes the connection, which is what trips
      // req.signal — by then the stream's consumer is already gone, so
      // enqueue/close are expected to fail; swallow that rather than surface an
      // unhandled rejection for a Stop click.
      const send = (e: AiChartEvent) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));
        } catch {
          /* client already gone */
        }
      };
      try {
        for await (const event of runChart(body, user.id, req.signal)) send(event);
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
