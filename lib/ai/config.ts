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

export function isAiConfigured(): boolean {
  try {
    return !!process.env[AI_API_KEY_ENV[resolveProvider()]];
  } catch {
    return false;
  }
}
