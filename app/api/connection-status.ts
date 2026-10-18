import type { CacheKey } from "@/lib/cache";

export const CONNECTION_STATUS_TTL_SECONDS = 30;

export function connectionStatusKey(connectionId: string): CacheKey {
  return ["connection-status", connectionId];
}
