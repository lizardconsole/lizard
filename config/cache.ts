import { tmpdir } from "node:os";
import path from "node:path";
import { env } from "./env";

export const CACHE_URL = env.str("LIZARD_CACHE_URL", `sqlite://${path.join(tmpdir(), "lizard-cache", "cache.sqlite")}`);
export const CLIENT_CACHE_MAX_BYTES = env.int("LIZARD_CLIENT_CACHE_MAX_BYTES", 5 * 1024 * 1024, { min: 1024 });
