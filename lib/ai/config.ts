// Which AI provider is selected, and whether it has a key — decided entirely
// from env vars.
//
// Split out of app/api/ai/provider.ts, which imports all four @ai-sdk/*
// packages at module scope to build the actual LanguageModel. The
// authenticated layout needs the boolean below on every render, and pulling
// four provider SDKs into the layout's module graph to read two environment
// variables would be a poor trade. Nothing here imports an SDK.
export type AiProvider = "anthropic" | "openai" | "google" | "deepseek";

export const AI_PROVIDERS: AiProvider[] = ["anthropic", "openai", "google", "deepseek"];

export const AI_API_KEY_ENV: Record<AiProvider, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  google: "GOOGLE_GENERATIVE_AI_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
};

export const AI_DEFAULT_MODEL: Record<AiProvider, string> = {
  anthropic: "claude-sonnet-5",
  openai: "gpt-5",
  google: "gemini-2.5-flash",
  deepseek: "deepseek-chat",
};

export class AiConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiConfigError";
  }
}

export function resolveProvider(): AiProvider {
  const raw = (process.env.LIZARD_AI_PROVIDER || "anthropic").trim().toLowerCase();
  if ((AI_PROVIDERS as string[]).includes(raw)) return raw as AiProvider;
  throw new AiConfigError(`Unknown LIZARD_AI_PROVIDER "${raw}". Use one of: ${AI_PROVIDERS.join(", ")}.`);
}

// Env var reads only, so it's cheap enough to call during every server render.
// Gates whether any AI entry point renders at all, instead of showing one
// that's guaranteed to error.
export function isAiConfigured(): boolean {
  try {
    return !!process.env[AI_API_KEY_ENV[resolveProvider()]];
  } catch {
    return false; // unknown LIZARD_AI_PROVIDER value
  }
}
