import { z } from "zod";
import { validateRequest, guardStream } from "@/app/api/ai/sse";
import {
  LLM_DASHBOARD_MAX_EXPLORATION_STEPS,
  LLM_DASHBOARD_PANEL_STEPS_CEILING,
  LLM_MAX_SCOPE_CONNECTIONS,
  LLM_DEFAULT_TEMPERATURE,
} from "@/config";
import type { AiDashboardPanelEvent } from "@/lib/types";
import { dashboardVariableSchema } from "@/lib/schemas/dashboard";
import { actorOf, type Actor } from "@/lib/auth/actor";
import { fail } from "@/lib/api";
import { sse } from "@/lib/sse";
import { panelBriefSchema } from "../plan-schema";
import { connectionNames } from "@/lib/metadata/dashboard";
import { generateDashboardPanel } from "./panel";

const bodySchema = z
  .object({
    prompt: z.string().min(1),
    connections: z
      .array(z.string())
      .min(1, "Pick at least one connection to plan against.")
      .max(LLM_MAX_SCOPE_CONNECTIONS, `Pick at most ${LLM_MAX_SCOPE_CONNECTIONS} connections — select the ones you need.`),
    brief: panelBriefSchema.extend({ id: z.string() }),
    variables: z.array(dashboardVariableSchema).default([]),
    wantsDateRange: z.boolean().default(true),
    autoDetectRelations: z.boolean().default(false),
    maxExplorationSteps: z
      .number()
      .int()
      .min(2)
      .transform((steps) => Math.min(steps, LLM_DASHBOARD_PANEL_STEPS_CEILING))
      .default(LLM_DASHBOARD_MAX_EXPLORATION_STEPS),
    temperature: z.number().min(0).max(1).default(LLM_DEFAULT_TEMPERATURE),
    schemas: z.array(z.string()).optional(),
  })
  .refine((b) => !b.schemas?.length || b.connections.length === 1, {
    message: "schemas requires a single connection",
    path: ["schemas"],
  });

export const maxDuration = 300;

async function* runPanel(body: z.infer<typeof bodySchema>, actor: Actor, signal: AbortSignal): AsyncGenerator<AiDashboardPanelEvent> {
  const panel = yield* generateDashboardPanel({
    prompt: body.prompt,
    brief: body.brief,
    scope: await connectionNames(body.connections),
    schemas: body.schemas,
    variables: body.variables,
    wantsDateRange: body.wantsDateRange,
    autoDetectRelations: body.autoDetectRelations,
    maxExplorationSteps: body.maxExplorationSteps,
    temperature: body.temperature,
    actor,
    signal,
  });
  yield { type: "panel", panel };
}

export async function POST(req: Request) {
  try {
    const { user, body } = await validateRequest(req, bodySchema);
    return sse(guardStream(runPanel(body, actorOf(user), req.signal)));
  } catch (e) {
    return fail(e);
  }
}
