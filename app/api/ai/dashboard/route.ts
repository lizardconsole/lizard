import { z } from "zod";
import { planDashboard } from "./plan";
import { validateRequest, guardStream } from "@/app/api/ai/sse";
import { AI_MAX_SCOPE_CONNECTIONS } from "@/config";
import type { AiDashboardEvent } from "@/lib/types";
import { fail } from "@/lib/api";
import { sse } from "@/lib/sse";

const bodySchema = z
  .object({
    prompt: z.string().min(1),
    connections: z
      .array(z.string())
      .min(1, "Pick at least one connection to plan against.")
      .max(
        AI_MAX_SCOPE_CONNECTIONS,
        `Pick at most ${AI_MAX_SCOPE_CONNECTIONS} connections — select the ones you need.`,
      ),
    autoDetectRelations: z.boolean().optional(),
    schemas: z.array(z.string()).optional(),
  })
  .refine((b) => !b.schemas?.length || b.connections.length === 1, {
    message: "schemas requires a single connection",
    path: ["schemas"],
  });

export const maxDuration = 120;

async function* runDashboardGenerate(
  body: z.infer<typeof bodySchema>,
  actorId: string,
  signal: AbortSignal,
): AsyncGenerator<AiDashboardEvent, void, unknown> {
  yield* planDashboard(body.prompt, body.connections, {
    autoDetectRelations: body.autoDetectRelations ?? false,
    signal,
    schemas: body.schemas,
    actor: actorId,
  });
}

export async function POST(req: Request) {
  try {
    const { user, body } = await validateRequest(req, bodySchema);
    return sse(guardStream(runDashboardGenerate(body, user.id, req.signal)));
  } catch (e) {
    return fail(e);
  }
}
