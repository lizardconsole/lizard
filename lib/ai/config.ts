import { env } from "@/config/env";

export type LLMProvider = "anthropic" | "openai" | "google" | "deepseek";

export type LLMApi = "responses" | "chat";

export const LLM_PROVIDERS: LLMProvider[] = ["anthropic", "openai", "google", "deepseek"];

export const LLM_APIS: LLMApi[] = ["responses", "chat"];

export const LLM_URL_ENV = "LIZARD_LLM_URL";

const LLM_URL_PARAMS = new Set(["provider", "model", "api"]);

export const OFFICIAL_LLM_HOSTS: Record<string, LLMProvider> = {
  "api.anthropic.com": "anthropic",
  "api.openai.com": "openai",
  "generativelanguage.googleapis.com": "google",
  "api.deepseek.com": "deepseek",
};

export interface LLMSettings {
  provider: LLMProvider;
  api: LLMApi | undefined;
  model: string;
  apiKey: string;
  baseURL: string;
}

export class AiConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiConfigError";
  }
}

function parseProvider(url: URL): LLMProvider {
  const raw = url.searchParams.get("provider");
  if (raw) {
    if ((LLM_PROVIDERS as string[]).includes(raw)) return raw as LLMProvider;
    throw new AiConfigError(`${LLM_URL_ENV} ?provider= must be one of ${LLM_PROVIDERS.join(", ")} (got "${raw}")`);
  }
  const official = OFFICIAL_LLM_HOSTS[url.hostname];
  if (official) return official;
  throw new AiConfigError(`${LLM_URL_ENV} can't tell which provider ${url.hostname} is — add ?provider=${LLM_PROVIDERS.join("|")}`);
}

function parseApi(url: URL, provider: LLMProvider): LLMApi | undefined {
  const raw = url.searchParams.get("api");
  if (provider !== "openai") {
    if (raw) throw new AiConfigError(`${LLM_URL_ENV} ?api= only applies to provider openai`);
    return undefined;
  }
  if (!raw) return "responses";
  if ((LLM_APIS as string[]).includes(raw)) return raw as LLMApi;
  throw new AiConfigError(`${LLM_URL_ENV} ?api= must be one of ${LLM_APIS.join(", ")} (got "${raw}")`);
}

function parseModel(url: URL): string {
  const model = url.searchParams.get("model");
  if (model) return model;
  throw new AiConfigError(`${LLM_URL_ENV} for ${url.hostname} needs ?model=<model>`);
}

function parseBaseUrl(url: URL): string {
  const base = new URL(url.href);
  base.username = "";
  base.password = "";
  base.search = "";
  base.hash = "";
  return base.href;
}

export function parseLLMUrl(url: URL): LLMSettings {
  const unknown = [...url.searchParams.keys()].filter((key) => !LLM_URL_PARAMS.has(key));
  if (unknown.length > 0) {
    throw new AiConfigError(`${LLM_URL_ENV} has unknown option(s) ${unknown.join(", ")} — only provider, model and api are supported`);
  }
  const provider = parseProvider(url);
  return {
    provider,
    api: parseApi(url, provider),
    model: parseModel(url),
    apiKey: decodeURIComponent(url.password),
    baseURL: parseBaseUrl(url),
  };
}

const llmUrl = env.url(LLM_URL_ENV);

export const llmSettings: LLMSettings | null = llmUrl ? parseLLMUrl(llmUrl) : null;
