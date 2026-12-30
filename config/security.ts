import { env } from "./env";

export const ENCRYPTION_KEY = env("LIZARD_ENCRYPTION_KEY")!;
export const COOKIE_SECURE = env.bool("LIZARD_COOKIE_SECURE");
export const APP_REQUESTS_PER_MINUTE = env.int("LIZARD_APP_REQUESTS_PER_MINUTE", 300, { min: 1, max: 100_000 });
