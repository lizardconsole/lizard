import { getConnectionCatalog } from "@/lib/introspect/catalog";
import { readableConnectionIds } from "@/lib/auth/store";
import type { User } from "@/lib/auth/store";
import { CrudError } from "@/lib/errors";
import {
  getConnection,
  listVirtualFksForConnection,
  listTableOverridesForConnection,
  listColumnOverridesForConnection,
} from "@/lib/metadata/store";
import { bothEndsReadable } from "@/app/api/virtual-fks/access";
import { buildRelations } from "./relations";
import { findSchemaIn } from "./catalog-index";
import { resolveCatalogTable } from "./catalog-table";
import { promoteColumns } from "./heuristics";
import { resolveColumnOverrides, resolveTableOverride } from "./overrides";
import type { ConnectionCatalog, ConnectionConfig, SchemaCatalog, CatalogResponse, TableInfo } from "@/lib/types";

interface ReadableCatalog {
  conn: ConnectionConfig;
  catalog: ConnectionCatalog;
  readable: Awaited<ReturnType<typeof readableConnectionIds>>;
  schemaCatalog: SchemaCatalog;
}

function pickSchema(catalog: ConnectionCatalog, schema: string | null): SchemaCatalog | undefined {
  if (schema) return findSchemaIn(catalog, schema);
  return (catalog.schemas.length === 1 ? catalog.schemas[0] : undefined) ?? catalog.schemas.find((s) => s.name === "public");
}

async function readableCatalog(user: User, connectionName: string, schema: string | null): Promise<ReadableCatalog> {
  const conn = await getConnection(connectionName);
  if (!conn || conn.disabled) throw new CrudError("Connection not found", 404);
  const readable = await readableConnectionIds(user);
  if (readable !== "all" && !readable.has(conn.id)) throw new CrudError("Access denied", 403);

  const catalog = await getConnectionCatalog(conn);
  if (catalog.error) throw new CrudError(catalog.error, 502);
  const schemaCatalog = pickSchema(catalog, schema);
  if (!schemaCatalog) throw new CrudError("Schema not found", 404);
  return { conn, catalog, readable, schemaCatalog };
}

export async function loadSchemaDetail(user: User, connectionName: string, schema: string | null): Promise<CatalogResponse> {
  const { conn, catalog, readable, schemaCatalog } = await readableCatalog(user, connectionName, schema);

  const virtualFks = (await listVirtualFksForConnection(catalog.connectionId)).filter(bothEndsReadable(readable));
  const otherIds = [...new Set(virtualFks.flatMap((v) => [v.fromConnection, v.toConnection]))];
  const others = await Promise.all(otherIds.map(getConnection));
  const existing = new Set(others.flatMap((c) => c?.id ?? []));
  const linked = virtualFks.filter((v) => existing.has(v.fromConnection) && existing.has(v.toConnection));
  const [tableOverrides, columnOverrides] = await Promise.all([
    listTableOverridesForConnection(catalog.connectionId),
    listColumnOverridesForConnection(catalog.connectionId),
  ]);
  const schemaName = schemaCatalog.name;

  return {
    schema: schemaName,
    tables: schemaCatalog.tables.map((t) =>
      resolveCatalogTable(
        t,
        conn.engine,
        resolveTableOverride(tableOverrides, catalog.connectionId, schemaName, t.name),
        resolveColumnOverrides(columnOverrides, catalog.connectionId, schemaName, t.name),
      ),
    ),
    relations: buildRelations(catalog, schemaName, linked),
  };
}

export async function loadTableDetail(user: User, connectionName: string, schema: string | null, tableName: string): Promise<TableInfo> {
  const { catalog, schemaCatalog } = await readableCatalog(user, connectionName, schema);
  const table = schemaCatalog.tables.find((t) => t.name === tableName);
  if (!table) throw new CrudError("Table not found", 404);
  const columnOverrides = await listColumnOverridesForConnection(catalog.connectionId);
  return promoteColumns(table, resolveColumnOverrides(columnOverrides, catalog.connectionId, schemaCatalog.name, tableName));
}
