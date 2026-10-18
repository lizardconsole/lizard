import type { CacheKey } from "@/lib/cache";

const CONNECTION_STATUS_OK_TTL_SECONDS = 30;
const CONNECTION_STATUS_FAILED_TTL_SECONDS = 5;

export interface ConnectionStatusResult {
  read: string | null;
  write: string | null;
}

export function connectionStatusTtl({ read, write }: ConnectionStatusResult): number {
  return read === null && write === null ? CONNECTION_STATUS_OK_TTL_SECONDS : CONNECTION_STATUS_FAILED_TTL_SECONDS;
}

export function connectionStatusKey(connectionId: string): CacheKey {
  return ["connection-status", connectionId];
}
