// Resolves the language model used for AI querying. Providers are
// interchangeable behind the Vercel AI SDK's LanguageModel interface, so
// swapping models never touches the prompting/validation logic in index.ts.
// Selected via env only (no UI): LIZARD_AI_PROVIDER + LIZARD_AI_MODEL.
import { anthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { google } from "@ai-sdk/google";
import { createDeepSeek } from "@ai-sdk/deepseek";
import type { LanguageModel } from "ai";
// The env-only half lives in lib/ai/config so callers that just need "is AI
// on?" — the authenticated layout, on every render — don't load the four
// SDKs imported above. Re-exported here so existing importers of this module
// are unaffected.
import {
  AI_API_KEY_ENV as API_KEY_ENV,
  AI_DEFAULT_MODEL as DEFAULT_MODEL,
  AiConfigError,
  resolveProvider,
  type AiProvider,
} from "@/lib/ai/config";

export { AiConfigError, isAiConfigured, type AiProvider } from "@/lib/ai/config";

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
