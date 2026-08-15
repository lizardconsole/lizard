// Static feature flags, read from env once per server render.
//
// Server-only (it reads process.env). Everything here must be the same for
// every user and every request — a per-user decision is a permission, not a
// flag, and belongs with the auth checks instead.
//
// To add a flag: one field, one line in readFeatureFlags. The client picks it
// up with useFlag("name") and needs no other change.
import { isAiConfigured } from "@/lib/ai/config";

export interface FeatureFlags {
  /** Any AI provider configured — gates every AI entry point. */
  ai: boolean;
}

export function readFeatureFlags(): FeatureFlags {
  return {
    ai: isAiConfigured(),
  };
}
