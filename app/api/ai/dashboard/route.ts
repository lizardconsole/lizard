import { z } from "zod";
import { planDashboard } from "./plan";
import { validateRequest, guardStream } from "@/app/api/ai/sse";
import {
  LLM_MAX_SCOPE_CONNECTIONS,
  LLM_DASHBOARD_MAX_EXPLORATION_STEPS,
  LLM_MAX_EXPLORATION_STEPS_CEILING,
  LLM_TEMPERATURE_DEFAULT,
} from "@/config";
import type { AiDashboardEvent } from "@/lib/types";
import { fail } from "@/lib/api";
import { sse } from "@/lib/sse";

const bodySchema = z
  .object({
    prompt: z.string().min(1),
    connections: z
      .array(z.string())
      .min(1, "Pick at least one connection to plan against.")
      .max(LLM_MAX_SCOPE_CONNECTIONS, `Pick at most ${LLM_MAX_SCOPE_CONNECTIONS} connections — select the ones you need.`),
    autoDetectRelations: z.boolean().optional(),
    wantsDateRange: z.boolean().default(true),
    maxExplorationSteps: z.number().int().min(4).max(LLM_MAX_EXPLORATION_STEPS_CEILING).default(LLM_DASHBOARD_MAX_EXPLORATION_STEPS),
    temperature: z.number().min(0).max(1).default(LLM_TEMPERATURE_DEFAULT),
    schemas: z.array(z.string()).optional(),
  })
  .refine((b) => !b.schemas?.length || b.connections.length === 1, {
    message: "schemas requires a single connection",
    path: ["schemas"],
  });

export const maxDuration = 300;

async function* runDashboardGenerate(
  body: z.infer<typeof bodySchema>,
  actorId: string,
  signal: AbortSignal,
): AsyncGenerator<AiDashboardEvent, void, unknown> {
  yield* planDashboard(body.prompt, body.connections, {
    autoDetectRelations: body.autoDetectRelations ?? false,
    wantsDateRange: body.wantsDateRange,
    maxExplorationSteps: body.maxExplorationSteps,
    temperature: body.temperature,
    signal,
    initialMessages: undefined,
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
