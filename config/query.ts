import { env } from "./env";

export const QUERY_BATCH_MAX = env.int("LIZARD_QUERY_BATCH_MAX", 100);

export const SQL_COMPLETION_MAX_CONNECTIONS = env.int("LIZARD_SQL_COMPLETION_MAX_CONNECTIONS", 4);
