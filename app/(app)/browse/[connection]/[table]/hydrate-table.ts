import { setTimeout as sleep } from "node:timers/promises";
import type { QueryClient } from "@tanstack/react-query";
import { TABLE_SSR_MAX_COLUMNS, TABLE_SSR_TIMEOUT_MS } from "@/config";
import type { User } from "@/lib/auth/store";
import { loadConnectionOption } from "@/lib/auth/connection-option";
import { loadSchemaDetail } from "@/lib/introspect/schema-detail";
import { connectionByNameKey, schemaMetaKey } from "@/lib/query-keys";
import type { SchemaDetail } from "@/lib/types";

function columnCount(detail: SchemaDetail): number {
  return detail.tables.reduce((total, table) => total + table.columns.length, 0);
}

function settledOrNull<T>(work: Promise<T>): Promise<T | null> {
  return Promise.race([work.catch(() => null), sleep(TABLE_SSR_TIMEOUT_MS, null, { ref: false })]);
}

export async function hydrateTable(qc: QueryClient, user: User, connection: string, schema: string | undefined): Promise<void> {
  const name = decodeURIComponent(connection);
  const [option, detail] = await Promise.all([
    settledOrNull(loadConnectionOption(user, name)),
    settledOrNull(loadSchemaDetail(user, connection, schema ?? null)),
  ]);
  if (!option || !detail || columnCount(detail) > TABLE_SSR_MAX_COLUMNS) return;
  qc.setQueryData(connectionByNameKey(connection), option);
  qc.setQueryData(schemaMetaKey(connection, schema), detail);
}
