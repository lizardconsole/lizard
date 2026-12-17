import { env } from "./env";

export const IMPORT_BATCH_SIZE = env.int("LIZARD_IMPORT_BATCH_SIZE", 1_000, { min: 1 });

export const IMPORT_JSON_MAX_BYTES = env.int("LIZARD_IMPORT_JSON_MAX_BYTES", 10 * 1024 * 1024, { min: 1 });

export const IMPORT_MAX_ERRORS = env.int("LIZARD_IMPORT_MAX_ERRORS", 1_000, { min: 1 });

export const IMPORT_MAX_ERROR_DETAILS = env.int("LIZARD_IMPORT_MAX_ERROR_DETAILS", 100);
