// AI planning-agent limits — how far the on-demand schema-exploration tool
// loop can go, and the sampling defaults for generation.
import { env } from "./env";

export const AI_MAX_EXPLORATION_STEPS = env.int("LIZARD_AI_MAX_EXPLORATION_STEPS", 8);
export const AI_DASHBOARD_MAX_EXPLORATION_STEPS = env.int("LIZARD_AI_DASHBOARD_MAX_EXPLORATION_STEPS", 16);
export const AI_MAX_EXPLORATION_STEPS_CEILING = env.int("LIZARD_AI_MAX_EXPLORATION_STEPS_CEILING", 40);

export const AI_TEMPERATURE_DEFAULT = env.number("LIZARD_AI_TEMPERATURE_DEFAULT", 0.3, { min: 0, max: 1 });

export const AI_PANEL_FIX_MAX_STEPS = env.int("LIZARD_AI_PANEL_FIX_MAX_STEPS", 4);
export const AI_DASHBOARD_VALIDATION_CONCURRENCY = env.int("LIZARD_AI_DASHBOARD_VALIDATION_CONCURRENCY", 6);
export const AI_MAX_SCOPE_CONNECTIONS = env.int("LIZARD_AI_MAX_SCOPE_CONNECTIONS", 50);
export const AI_MAX_DYNAMIC_CROSS_DB_CONNECTIONS = env.int("LIZARD_AI_MAX_DYNAMIC_CROSS_DB_CONNECTIONS", 20);
export const AI_SKELETON_CHAR_BUDGET = env.int("LIZARD_AI_SKELETON_CHAR_BUDGET", 60_000);
export const AI_SEARCH_DBML_CHAR_BUDGET = env.int("LIZARD_AI_SEARCH_DBML_CHAR_BUDGET", 6_000);
export const AI_MAX_QUERY_RETRIES = env.int("LIZARD_AI_MAX_QUERY_RETRIES", 3);
export const AI_DASHBOARD_FIX_MAX_RETRIES = env.int("LIZARD_AI_DASHBOARD_FIX_MAX_RETRIES", 2);

export const AI_PROMPT_CACHE_TTL = env.str("LIZARD_AI_PROMPT_CACHE_TTL", "1h") as "5m" | "1h";
