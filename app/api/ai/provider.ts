import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createDeepSeek } from "@ai-sdk/deepseek";
import type { LanguageModel } from "ai";
import { AiConfigError, LLM_URL_ENV, llmSettings, type LLMSettings } from "@/lib/ai/config";

function createModel(settings: LLMSettings): LanguageModel {
  const options = { apiKey: settings.apiKey, baseURL: settings.baseURL };
  switch (settings.provider) {
    case "anthropic":
      return createAnthropic(options)(settings.model);
    case "openai":
      return settings.api === "chat" ? createOpenAI(options).chat(settings.model) : createOpenAI(options)(settings.model);
    case "google":
      return createGoogleGenerativeAI(options)(settings.model);
    case "deepseek":
      return createDeepSeek(options)(settings.model);
  }
}

const model = llmSettings ? createModel(llmSettings) : null;

export function getAiModel(): LanguageModel {
  if (!model) throw new AiConfigError(`Set ${LLM_URL_ENV} in the environment to enable AI querying (see .env.example).`);
  return model;
}
