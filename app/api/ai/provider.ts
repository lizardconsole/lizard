// Resolves the language model used for AI querying. Providers are
// interchangeable behind the Vercel AI SDK's LanguageModel interface, so
// swapping models never touches the prompting/validation logic in index.ts.
// Selected via env only (no UI): LIZARD_AI_PROVIDER + LIZARD_AI_MODEL.
import { anthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { google } from "@ai-sdk/google";
import { createDeepSeek } from "@ai-sdk/deepseek";
import type { LanguageModel } from "ai";

export type AiProvider = "anthropic" | "openai" | "google" | "deepseek";

const PROVIDERS: AiProvider[] = ["anthropic", "openai", "google", "deepseek"];

const DEFAULT_MODEL: Record<AiProvider, string> = {
  anthropic: "claude-sonnet-5",
  openai: "gpt-5",
  google: "gemini-2.5-flash",
  deepseek: "deepseek-chat",
};

const API_KEY_ENV: Record<AiProvider, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  google: "GOOGLE_GENERATIVE_AI_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
};

export class AiConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiConfigError";
  }
}

type OpenAiApi = "responses" | "chat";
const OPENAI_APIS: OpenAiApi[] = ["responses", "chat"];

// Which OpenAI-shaped endpoint to call. Defaults to "responses" — the AI SDK's
// own default for the plain `openai(modelId)` call — but some OpenAI-compatible
// gateways (LiteLLM fronting Gemini, seen in practice) serialize a tool-only
// turn's Responses-API output as `content: [{ type: "output_text", text: null
// }]`, which fails the SDK's schema (text must be a string) and throws
// "Invalid JSON response" on every exploration step that doesn't also produce
// text. Chat Completions doesn't have that failure mode on those gateways, so
// this is switchable per-endpoint rather than hardcoded either way.
function resolveOpenAiApi(): OpenAiApi {
  const raw = (process.env.LIZARD_AI_OPENAI_API || "responses").trim().toLowerCase();
  if ((OPENAI_APIS as string[]).includes(raw)) return raw as OpenAiApi;
  throw new AiConfigError(`Unknown LIZARD_AI_OPENAI_API "${raw}". Use one of: ${OPENAI_APIS.join(", ")}.`);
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
    const provider = resolveProvider();
    return !!process.env[API_KEY_ENV[provider]];
  } catch {
    return false; // unknown LIZARD_AI_PROVIDER value
  }
}

export function getAiModel(): LanguageModel {
  const provider = resolveProvider();
  const apiKeyEnv = API_KEY_ENV[provider];
  const hasKey = !!process.env[apiKeyEnv];
  if (!hasKey) {
    throw new AiConfigError(`Set ${apiKeyEnv} in the environment to enable AI querying with LIZARD_AI_PROVIDER=${provider} (see .env.example).`);
  }
  const modelId = process.env.LIZARD_AI_MODEL || DEFAULT_MODEL[provider];
  switch (provider) {
    case "anthropic":
      return anthropic(modelId);
    case "openai": {
      // OPENAI_BASE_URL lets this point at any OpenAI-compatible endpoint
      // instead of api.openai.com — a LiteLLM proxy, Azure OpenAI's
      // OpenAI-compatible route, a self-hosted gateway, etc. Unset, this
      // behaves exactly like the plain `openai` provider (its own default).
      const provider = getOpenAiProvider();
      return resolveOpenAiApi() === "chat" ? provider.chat(modelId) : provider(modelId);
    }
    case "google":
      return google(modelId);
    case "deepseek": {
      const deepseek = createDeepSeek({
        apiKey: process.env.DEEPSEEK_API_KEY,
      });
      return deepseek(modelId);
    }
  }
}
