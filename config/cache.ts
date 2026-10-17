import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { env } from "./env";

export const CACHE_URL = env.str("LIZARD_CACHE_URL", pathToFileURL(path.join(tmpdir(), "lizard-cache")).href);
export const FILE_CACHE_TTL_SECONDS = env.int("LIZARD_FILE_CACHE_TTL_SECONDS", 7 * 24 * 60 * 60, { min: 60 });
export const CLIENT_CACHE_MAX_BYTES = env.int("LIZARD_CLIENT_CACHE_MAX_BYTES", 5 * 1024 * 1024, { min: 1024 });
