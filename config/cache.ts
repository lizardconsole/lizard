import { tmpdir } from "node:os";
import { joinRuntimePath } from "@/lib/resolve-path";
import { env } from "./env";

export const CACHE_URL = env.url("LIZARD_CACHE_URL", `sqlite://${joinRuntimePath(tmpdir(), "lizard-cache", "cache.sqlite")}`);
export const CLIENT_CACHE_MAX_BYTES = env.int("LIZARD_CLIENT_CACHE_MAX_BYTES", 5 * 1024 * 1024, { min: 1024 });
export const FILE_CACHE_SHARE_MAX_BYTES = env.int("LIZARD_FILE_CACHE_SHARE_MAX_BYTES", 256 * 1024 * 1024, { min: 0 });
