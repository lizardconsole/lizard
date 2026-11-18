import { z } from "zod";
import { fail } from "@/lib/api";
import { sse } from "@/lib/sse";
import { permission } from "@/lib/auth/permission";
import { DOCTOR_PHASES, type DoctorPhase } from "@/lib/types";
import { AI_TEMPERATURE_DEFAULT } from "@/config";
import { RELATIONSHIP_DEFAULTS, RELATIONSHIP_LIMITS } from "@/lib/ai/doctor-settings";
import { guardStream } from "../sse";
import { diagnoseConnection } from "./diagnose";

const bodySchema = z.object({
  connectionId: z.string().min(1),
  phases: z.array(z.enum(DOCTOR_PHASES as [DoctorPhase, ...DoctorPhase[]])).default(DOCTOR_PHASES),
  relabelAll: z.boolean().default(false),
  fresh: z.boolean().default(false),
  temperature: z.number().min(0).max(1).default(AI_TEMPERATURE_DEFAULT),
  relationshipSteps: z
    .number()
    .int()
    .min(RELATIONSHIP_LIMITS.relationshipSteps.min)
    .max(RELATIONSHIP_LIMITS.relationshipSteps.max)
    .catch(RELATIONSHIP_DEFAULTS.relationshipSteps),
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

export async function POST(req: Request) {
  try {
    const body = bodySchema.parse(await req.json());
    await permission.connection(body.connectionId, "write");
    return sse(guardStream(diagnoseConnection({ ...body, signal: req.signal })));
  } catch (e) {
    return fail(e);
  }
}
