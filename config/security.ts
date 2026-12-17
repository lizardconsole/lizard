import { env } from "./env";

export const ENCRYPTION_KEY = env("LIZARD_ENCRYPTION_KEY")!;
export const COOKIE_SECURE = env.bool("LIZARD_COOKIE_SECURE");
