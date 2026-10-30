import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createDeepSeek } from "@ai-sdk/deepseek";
import type { LanguageModel } from "ai";
import { env } from "@/config/env";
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

interface ProviderSettings {
  apiKey?: string;
  baseURL?: string;
}

function resolveOpenAiApi(): OpenAiApi {
  const raw = (process.env.LIZARD_AI_OPENAI_API || "responses").trim().toLowerCase();
  if ((OPENAI_APIS as string[]).includes(raw)) return raw as OpenAiApi;
  throw new AiConfigError(`Unknown LIZARD_AI_OPENAI_API "${raw}". Use one of: ${OPENAI_APIS.join(", ")}.`);
}

function providerSettings(apiKeyEnv: string, baseUrlEnv?: string): ProviderSettings {
  const apiKey = process.env[apiKeyEnv];
  const baseURL = baseUrlEnv ? env.url(baseUrlEnv)?.href : undefined;
  return { ...(apiKey ? { apiKey } : {}), ...(baseURL ? { baseURL } : {}) };
}

const FACTORIES: Record<AiProvider, () => ModelFactory> = {
  anthropic: () => {
    const provider = createAnthropic(providerSettings("ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"));
    return (modelId) => provider(modelId);
  },
  openai: () => {
    const provider = createOpenAI(providerSettings("OPENAI_API_KEY", "OPENAI_BASE_URL"));
    return (modelId) => (resolveOpenAiApi() === "chat" ? provider.chat(modelId) : provider(modelId));
  },
  google: () => {
    const provider = createGoogleGenerativeAI(providerSettings("GOOGLE_GENERATIVE_AI_API_KEY"));
    return (modelId) => provider(modelId);
  },
  deepseek: () => {
    const provider = createDeepSeek(providerSettings("DEEPSEEK_API_KEY"));
    return (modelId) => provider(modelId);
  },
};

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
