// Selected via env only (no UI): LIZARD_AI_PROVIDER + LIZARD_AI_MODEL.
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createDeepSeek } from "@ai-sdk/deepseek";
import type { LanguageModel } from "ai";
import {
  AI_API_KEY_ENV as API_KEY_ENV,
  AI_DEFAULT_MODEL as DEFAULT_MODEL,
  AiConfigError,
  resolveProvider,
  type AiProvider,
} from "@/lib/ai/config";

export { AiConfigError, isAiConfigured, type AiProvider } from "@/lib/ai/config";

type ModelFactory = (modelId: string) => LanguageModel;

type OpenAiApi = "responses" | "chat";
const OPENAI_APIS: OpenAiApi[] = ["responses", "chat"];

// Some OpenAI-compatible gateways (LiteLLM fronting Gemini, seen in practice)
// serialize a tool-only turn's Responses-API output in a shape the AI SDK's
// schema rejects. Chat Completions doesn't hit that on those gateways.
function resolveOpenAiApi(): OpenAiApi {
  const raw = (process.env.LIZARD_AI_OPENAI_API || "responses").trim().toLowerCase();
  if ((OPENAI_APIS as string[]).includes(raw)) return raw as OpenAiApi;
  throw new AiConfigError(`Unknown LIZARD_AI_OPENAI_API "${raw}". Use one of: ${OPENAI_APIS.join(", ")}.`);
}

const FACTORIES: Record<AiProvider, () => ModelFactory> = {
  anthropic: () => {
    const provider = createAnthropic({
      apiKey: process.env.ANTHROPIC_API_KEY,
      baseURL: process.env.ANTHROPIC_BASE_URL || undefined,
    });
    return (modelId) => provider(modelId);
  },
  openai: () => {
    const provider = createOpenAI({
      apiKey: process.env.OPENAI_API_KEY,
      baseURL: process.env.OPENAI_BASE_URL || undefined,
    });
    return (modelId) => (resolveOpenAiApi() === "chat" ? provider.chat(modelId) : provider(modelId));
  },
  google: () => {
    const provider = createGoogleGenerativeAI({ apiKey: process.env.GOOGLE_GENERATIVE_AI_API_KEY });
    return (modelId) => provider(modelId);
  },
  deepseek: () => {
    const provider = createDeepSeek({ apiKey: process.env.DEEPSEEK_API_KEY });
    return (modelId) => provider(modelId);
  },
};

// Not resolved at module load: an AI key is optional for the app as a whole,
// so this can only throw once someone actually asks for a model, not on
// import. The provider client itself is still only constructed once per
// process — this cache is what makes repeat calls just a lookup.
const factoryCache = new Map<AiProvider, ModelFactory>();

export function getAiModel(): LanguageModel {
  const provider = resolveProvider();
  const apiKeyEnv = API_KEY_ENV[provider];
  if (!process.env[apiKeyEnv]) {
    throw new AiConfigError(
      `Set ${apiKeyEnv} in the environment to enable AI querying with LIZARD_AI_PROVIDER=${provider} (see .env.example).`,
    );
  }
  let factory = factoryCache.get(provider);
  if (!factory) {
    factory = FACTORIES[provider]();
    factoryCache.set(provider, factory);
  }
  const modelId = process.env.LIZARD_AI_MODEL || DEFAULT_MODEL[provider];
  return factory(modelId);
}
