import { env } from "./env";

const LOG_LEVELS = new Set(["fatal", "error", "warn", "info", "debug", "trace", "silent"] as const);

export const LOG_LEVEL = env.oneOf("LIZARD_LOG_LEVEL", LOG_LEVELS, "info");
export const LOG_PRETTY = env.bool("LIZARD_LOG_PRETTY", process.env.NODE_ENV !== "production");
export const LOG_QUERIES = env.bool("LIZARD_LOG_QUERIES");
export const LOG_QUERY_PARAMS = env.bool("LIZARD_LOG_QUERY_PARAMS");
export const LOG_AI_CALLS = env.bool("LIZARD_LOG_AI_CALLS");
export const SLOW_QUERY_THRESHOLD = env.int("LIZARD_SLOW_QUERY_THRESHOLD", 500, { max: 3_600_000 });
