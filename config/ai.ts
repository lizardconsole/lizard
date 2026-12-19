import { env } from "./env";

const LLM_PROVIDERS = new Set(["anthropic", "openai", "google", "deepseek"] as const);

export type LLMProvider = typeof LLM_PROVIDERS extends ReadonlySet<infer T> ? T : never;

const LLM_APIS = new Set(["responses", "chat"] as const);

export type LLMApi = typeof LLM_APIS extends ReadonlySet<infer T> ? T : never;

const LLM_URL_PARAMS = new Set(["provider", "model", "api"]);

const OFFICIAL_LLM_HOSTS: Record<string, LLMProvider> = {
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

export class LLMConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LLMConfigError";
  }
}

function parseProvider(url: URL): LLMProvider {
  const raw = url.searchParams.get("provider") as LLMProvider | null;
  if (raw) {
    if (LLM_PROVIDERS.has(raw)) return raw;
    throw new LLMConfigError(`LIZARD_LLM_URL ?provider= must be one of ${[...LLM_PROVIDERS].join(", ")} (got "${raw}")`);
  }
  const official = OFFICIAL_LLM_HOSTS[url.hostname];
  if (official) return official;
  throw new LLMConfigError(`LIZARD_LLM_URL can't tell which provider ${url.hostname} is — add ?provider=${[...LLM_PROVIDERS].join("|")}`);
}

function parseApi(url: URL, provider: LLMProvider): LLMApi | undefined {
  const raw = url.searchParams.get("api") as LLMApi | null;
  if (provider !== "openai") {
    if (raw) throw new LLMConfigError(`LIZARD_LLM_URL ?api= only applies to provider openai`);
    return undefined;
  }
  if (!raw) return "responses";
  if (LLM_APIS.has(raw)) return raw;
  throw new LLMConfigError(`LIZARD_LLM_URL ?api= must be one of ${[...LLM_APIS].join(", ")} (got "${raw}")`);
}

function parseModel(url: URL): string {
  const model = url.searchParams.get("model");
  if (model) return model;
  throw new LLMConfigError(`LIZARD_LLM_URL for ${url.hostname} needs ?model=<model>`);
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
    throw new LLMConfigError(`LIZARD_LLM_URL has unknown option(s) ${unknown.join(", ")} — only provider, model and api are supported`);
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

const llmUrl = env.url("LIZARD_LLM_URL");

export const llmSettings: LLMSettings | null = llmUrl ? parseLLMUrl(llmUrl) : null;

export const LLM_MAX_EXPLORATION_STEPS = env.int("LIZARD_LLM_MAX_EXPLORATION_STEPS", 8);
export const LLM_DASHBOARD_MAX_EXPLORATION_STEPS = env.int("LIZARD_LLM_DASHBOARD_MAX_EXPLORATION_STEPS", 6);
export const LLM_DASHBOARD_OUTLINE_CHAR_BUDGET = env.int("LIZARD_LLM_DASHBOARD_OUTLINE_CHAR_BUDGET", 30_000);
export const LLM_DASHBOARD_PANEL_CONCURRENCY = env.int("LIZARD_LLM_DASHBOARD_PANEL_CONCURRENCY", 3, { min: 1 });
export const LLM_DASHBOARD_PANEL_STEPS_CEILING = env.int("LIZARD_LLM_DASHBOARD_PANEL_STEPS_CEILING", 10, { min: 2 });
export const LLM_MAX_EXPLORATION_STEPS_CEILING = env.int("LIZARD_LLM_MAX_EXPLORATION_STEPS_CEILING", 40);

export const LLM_DEFAULT_TEMPERATURE = env.number("LIZARD_LLM_DEFAULT_TEMPERATURE", 0.3, { min: 0, max: 1 });

export const LLM_PANEL_FIX_MAX_STEPS = env.int("LIZARD_LLM_PANEL_FIX_MAX_STEPS", 4);
export const LLM_PANEL_FIX_MAX_STEPS_CEILING = env.int("LIZARD_LLM_PANEL_FIX_MAX_STEPS_CEILING", 10, { min: 2 });
export const LLM_DASHBOARD_VALIDATION_CONCURRENCY = env.int("LIZARD_LLM_DASHBOARD_VALIDATION_CONCURRENCY", 6);
export const LLM_MAX_SCOPE_CONNECTIONS = env.int("LIZARD_LLM_MAX_SCOPE_CONNECTIONS", 50);
export const LLM_SKELETON_CHAR_BUDGET = env.int("LIZARD_LLM_SKELETON_CHAR_BUDGET", 60_000);
export const LLM_SEARCH_DBML_CHAR_BUDGET = env.int("LIZARD_LLM_SEARCH_DBML_CHAR_BUDGET", 6_000);
export const LLM_MAX_QUERY_RETRIES = env.int("LIZARD_LLM_MAX_QUERY_RETRIES", 3);
export const LLM_QUERY_HISTORY_MESSAGES = env.int("LIZARD_LLM_QUERY_HISTORY_MESSAGES", 24);

export const LLM_PROMPT_CACHE_TTL = env.oneOf("LIZARD_LLM_PROMPT_CACHE_TTL", new Set(["5m", "1h"] as const), "1h");

export const LLM_DOCTOR_TABLE_BATCH_SIZE = env.int("LIZARD_LLM_DOCTOR_TABLE_BATCH_SIZE", 25);
export const LLM_DOCTOR_CONCURRENCY = env.int("LIZARD_LLM_DOCTOR_CONCURRENCY", 4);
export const LLM_DOCTOR_MAX_TAGS_PER_TABLE = env.int("LIZARD_LLM_DOCTOR_MAX_TAGS_PER_TABLE", 4);
export const LLM_DOCTOR_CANDIDATE_TABLES = env.int("LIZARD_LLM_DOCTOR_CANDIDATE_TABLES", 12);
export const LLM_DOCTOR_NAME_INDEX_CHAR_BUDGET = env.int("LIZARD_LLM_DOCTOR_NAME_INDEX_CHAR_BUDGET", 20_000);
export const LLM_DOCTOR_BATCH_CHAR_BUDGET = env.int("LIZARD_LLM_DOCTOR_BATCH_CHAR_BUDGET", 24_000);
export const LLM_DOCTOR_BATCH_TIMEOUT = env.int("LIZARD_LLM_DOCTOR_BATCH_TIMEOUT", 180_000, { min: 1_000 });
export const LLM_DOCTOR_CACHE_TTL_SECONDS = env.int("LIZARD_LLM_DOCTOR_CACHE_TTL_SECONDS", 7 * 24 * 60 * 60);

export const LLM_INDEX_DOCTOR_BATCH_SIZE = env.int("LIZARD_LLM_INDEX_DOCTOR_BATCH_SIZE", 20);
export const LLM_INDEX_DOCTOR_BATCH_CHAR_BUDGET = env.int("LIZARD_LLM_INDEX_DOCTOR_BATCH_CHAR_BUDGET", 30_000);
export const LLM_INDEX_DOCTOR_CONCURRENCY = env.int("LIZARD_LLM_INDEX_DOCTOR_CONCURRENCY", 4);

export const LLM_DOCTOR_PROBE_TIMEOUT = env.int("LIZARD_LLM_DOCTOR_PROBE_TIMEOUT", 15_000, { min: 1_000, max: 30_000 });
