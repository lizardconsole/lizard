import { ok, fail } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { isAiConfigured } from "@/app/api/ai/provider";

// Cheap boolean the client polls once (see components/use-ai-enabled.ts) to
// decide whether to render any AI entry point at all — otherwise a
// deployment with no provider key still shows buttons guaranteed to error.
export async function GET() {
  try {
    await requireUser();
    return ok({ enabled: isAiConfigured() });
  } catch (e) {
    return fail(e);
  }
}
