import { hashKey } from "@tanstack/react-query";
import { cacheNamespace } from "@/lib/cache";
import { logger } from "@/lib/logger";
import { getConnection } from "@/lib/metadata/store";

const DISTINCT_VALUES_TTL = 30_000;

function distinctValuesNamespace(connectionId: string, table: string) {
  return cacheNamespace(`distinct-values:${hashKey([connectionId, table])}`);
}

export async function cachedDistinctValues<T>(connection: string, table: string, key: unknown[], load: () => Promise<T>): Promise<T> {
  const connectionId = (await getConnection(connection))?.id ?? connection;
  const namespace = distinctValuesNamespace(connectionId, table);
  const id = hashKey(key);
  const hit = await namespace.get<T>(id).catch(() => undefined);
  if (hit !== undefined) return hit;
  const value = await load();
  await namespace
    .set(id, value, DISTINCT_VALUES_TTL)
    .catch((err: unknown) => logger.warn({ err, connectionId, table }, "distinct values cache write failed"));
  return value;
}

export function invalidateDistinctValues(connectionId: string, table: string): void {
  void distinctValuesNamespace(connectionId, table)
    .clear()
    .catch((err: unknown) => logger.warn({ err, connectionId, table }, "distinct values cache clear failed"));
}
