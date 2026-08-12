// Resolves the language model used for AI querying. Providers are
// interchangeable behind the Vercel AI SDK's LanguageModel interface, so
// swapping models never touches the prompting/validation logic in index.ts.
// Selected via env only (no UI): LIZARD_AI_PROVIDER + LIZARD_AI_MODEL.
import { anthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { google } from "@ai-sdk/google";
import type { LanguageModel } from "ai";

export type AiProvider = "anthropic" | "openai" | "google";

const PROVIDERS: AiProvider[] = ["anthropic", "openai", "google"];

const DEFAULT_MODEL: Record<AiProvider, string> = {
  anthropic: "claude-sonnet-5",
  openai: "gpt-5",
  google: "gemini-2.5-flash",
};

const API_KEY_ENV: Record<AiProvider, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  google: "GOOGLE_GENERATIVE_AI_API_KEY",
};

export class AiConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiConfigError";
  }
}

// `anthropic`/`google` above are already singleton provider instances built
// once at module load — OPENAI_BASE_URL means the openai one can't be a bare
// import the same way (it needs env read into it first), but it should still
// only be built once, not re-constructed on every getAiModel() call.
let openaiProvider: ReturnType<typeof createOpenAI> | null = null;
function getOpenAiProvider() {
  if (!openaiProvider) {
    openaiProvider = createOpenAI({
      apiKey: process.env.OPENAI_API_KEY,
      baseURL: process.env.OPENAI_BASE_URL || undefined,
    });
  }
  return openaiProvider;
}

function resolveProvider(): AiProvider {
  const raw = (process.env.LIZARD_AI_PROVIDER || "anthropic").trim().toLowerCase();
  if ((PROVIDERS as string[]).includes(raw)) return raw as AiProvider;
  throw new AiConfigError(`Unknown LIZARD_AI_PROVIDER "${raw}". Use one of: ${PROVIDERS.join(", ")}.`);
}

// Cheap enough to call per-request (env var reads only) — backs the
// /api/ai/status route the client uses to decide whether to render any AI
// entry point at all, instead of showing one that's guaranteed to error.
export function isAiConfigured(): boolean {
  try {
    return !!process.env[API_KEY_ENV[resolveProvider()]];
  } catch {
    return false; // unknown LIZARD_AI_PROVIDER value
  }
}

export function getAiModel(): LanguageModel {
  const provider = resolveProvider();
  const apiKeyEnv = API_KEY_ENV[provider];
  if (!process.env[apiKeyEnv]) {
    throw new AiConfigError(
      `Set ${apiKeyEnv} in the environment to enable AI querying with LIZARD_AI_PROVIDER=${provider} (see .env.example).`,
    );
  }
  const modelId = process.env.LIZARD_AI_MODEL || DEFAULT_MODEL[provider];
  switch (provider) {
    case "anthropic":
      return anthropic(modelId);
    case "openai":
      // OPENAI_BASE_URL lets this point at any OpenAI-compatible endpoint
      // instead of api.openai.com — a LiteLLM proxy, Azure OpenAI's
      // OpenAI-compatible route, a self-hosted gateway, etc. Unset, this
      // behaves exactly like the plain `openai` provider (its own default).
      return getOpenAiProvider()(modelId);
    case "google":
      return google(modelId);
  }
}
