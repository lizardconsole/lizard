import { z } from "zod";
import { createBody, handler } from "@/lib/handler";
import { sse } from "@/lib/sse";
import { permission } from "@/lib/auth/permission";
import { DOCTOR_PHASES, type DoctorPhase } from "@/lib/types";
import { LLM_DEFAULT_TEMPERATURE } from "@/config";
import { RELATIONSHIP_DEFAULTS, RELATIONSHIP_LIMITS } from "@/lib/ai/doctor-settings";
import { guardStream } from "../sse";
import { diagnoseConnection } from "./diagnose";

const bodySchema = z.object({
  connectionId: z.string().min(1),
  phases: z.array(z.enum(DOCTOR_PHASES as [DoctorPhase, ...DoctorPhase[]])).default(DOCTOR_PHASES),
  relabelAll: z.boolean().default(false),
  describeAll: z.boolean().default(false),
  fresh: z.boolean().default(false),
  temperature: z.number().min(0).max(1).default(LLM_DEFAULT_TEMPERATURE),
  sampleRows: z
    .number()
    .int()
    .min(RELATIONSHIP_LIMITS.sampleRows.min)
    .max(RELATIONSHIP_LIMITS.sampleRows.max)
    .catch(RELATIONSHIP_DEFAULTS.sampleRows),
  minMatchRatio: z
    .number()
    .min(0)
    .max(1)
    .catch(RELATIONSHIP_DEFAULTS.minMatchPercent / 100),
});

export const maxDuration = 300;

const getBody = createBody(bodySchema);

export const POST = handler(getBody, async function POST(req, body) {
  await permission.manage(body.connectionId);
  return sse(guardStream(diagnoseConnection({ ...body, signal: req.signal })));
});
