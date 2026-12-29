import type { CacheKey } from "@/lib/cache";

const CONNECTION_STATUS_OK_TTL = 30_000;
const CONNECTION_STATUS_FAILED_TTL = 5_000;

export interface ConnectionStatusResult {
  read: string | null;
  write: string | null;
}

export function connectionStatusTtl({ read, write }: ConnectionStatusResult): number {
  return read === null && write === null ? CONNECTION_STATUS_OK_TTL : CONNECTION_STATUS_FAILED_TTL;
}

export function connectionStatusKey(connectionId: string): CacheKey {
  return ["connection-status", connectionId];
}
