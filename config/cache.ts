import { tmpdir } from "node:os";
import { joinRuntimePath } from "@/lib/resolve-path";
import { env } from "./env";

export const CACHE_URL = env.url("LIZARD_CACHE_URL", `sqlite://${joinRuntimePath(tmpdir(), "lizard-cache", "cache.sqlite")}`);
export const CLIENT_CACHE_MAX_BYTES = env.int("LIZARD_CLIENT_CACHE_MAX_BYTES", 5 * 1024 * 1024, { min: 1024 });
export const FILE_CACHE_SHARE_MAX_BYTES = env.int("LIZARD_FILE_CACHE_SHARE_MAX_BYTES", 256 * 1024 * 1024, { min: 0 });
export const FILE_CACHE_BUILD_TIMEOUT_MS = env.int("LIZARD_FILE_CACHE_BUILD_TIMEOUT_MS", 30 * 60_000, {
  min: 1_000,
  max: 24 * 60 * 60_000,
});
