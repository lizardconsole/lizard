import { env } from "./env";

export const EXPORT_CHUNK_SIZE = env.int("LIZARD_EXPORT_CHUNK_SIZE", 5_000);

export const EXPORT_STREAM_TOKEN_TTL_SECONDS = env.int("LIZARD_EXPORT_STREAM_TOKEN_TTL", 60);
