import { setTimeout as sleep } from "node:timers/promises";
import type { QueryClient } from "@tanstack/react-query";
import { TABLE_SSR_MAX_COLUMNS, TABLE_SSR_TIMEOUT_MS } from "@/config";
import type { User } from "@/lib/auth/store";
import { loadConnectionOption } from "@/lib/auth/connection-option";
import { loadSchemaDetail } from "@/lib/introspect/schema-detail";
import { logger } from "@/lib/logger";
import { connectionByNameKey, schemaMetaKey } from "@/lib/query-keys";
import type { SchemaDetail } from "@/lib/types";

const log = logger.child({ component: "table-ssr" });

function columnCount(detail: SchemaDetail): number {
  return detail.tables.reduce((total, table) => total + table.columns.length, 0);
}

function decodeName(name: string): string {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

async function settledOrNull<T>(what: string, work: Promise<T>): Promise<T | null> {
  const timedOut = Symbol("timed out");
  const result = await Promise.race([work, sleep(TABLE_SSR_TIMEOUT_MS, timedOut, { ref: false })]).catch((err) => {
    log.warn({ err, what }, "table page data failed to load on the server");
    return null;
  });
  if (result === timedOut) {
    log.info({ what, timeoutMs: TABLE_SSR_TIMEOUT_MS }, "table page data too slow to load on the server, falling back to the browser");
    return null;
  }
  return result;
}

export async function hydrateTable(qc: QueryClient, user: User, connection: string, schema: string | undefined): Promise<void> {
  const name = decodeName(connection);
  const [option, detail] = await Promise.all([
    settledOrNull("connection", loadConnectionOption(user, name)),
    settledOrNull("schema", loadSchemaDetail(user, name, schema ?? null)),
  ]);
  if (option) qc.setQueryData(connectionByNameKey(connection), option);
  if (detail && columnCount(detail) <= TABLE_SSR_MAX_COLUMNS) qc.setQueryData(schemaMetaKey(connection, schema), detail);
}
