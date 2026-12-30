import type { ConnectionConfig, SchemaTable } from "@/lib/types";
import { guessDisplayColumn } from "@/lib/introspect/heuristics";
import { resolveTableOverride } from "@/lib/introspect/overrides";
import { listTableOverridesForConnection } from "@/lib/metadata/store";

export async function displayColumnFor(conn: ConnectionConfig, table: SchemaTable): Promise<string | null> {
  const override = resolveTableOverride(await listTableOverridesForConnection(conn.id), conn.id, table.schema, table.name);
  if (override?.displayColumn && table.columns.some((c) => c.name === override.displayColumn)) {
    return override.displayColumn;
  }
  return guessDisplayColumn(table);
}

export async function primaryKeyColumnsFor(conn: ConnectionConfig, table: SchemaTable): Promise<string[]> {
  if (table.primaryKey.length > 0) return table.primaryKey;
  const override = resolveTableOverride(await listTableOverridesForConnection(conn.id), conn.id, table.schema, table.name);
  return override?.primaryKey ?? [];
}
