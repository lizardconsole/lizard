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
import { supportsSchemas } from "@/lib/connection-files";
import type { ConnectionCatalog, SchemaCatalog, SchemaDetail } from "@/lib/types";

function pickSchema(catalog: ConnectionCatalog, schema: string | null): SchemaCatalog | undefined {
  if (schema) return catalog.schemas.find((s) => s.name === schema);
  return (catalog.schemas.length === 1 ? catalog.schemas[0] : undefined) ?? catalog.schemas.find((s) => s.name === "public");
}

export async function loadSchemaDetail(user: User, connectionName: string, schema: string | null): Promise<SchemaDetail> {
  const connConfig = await getConnection(connectionName);
  if (!connConfig || connConfig.disabled) throw new CrudError("Connection not found", 404);
  const readable = await readableConnectionIds(user);
  if (readable !== "all" && !readable.has(connConfig.id)) throw new CrudError("Access denied", 403);

  const catalog = await getConnectionCatalog(connConfig);
  if (catalog.error) throw new CrudError(catalog.error, 502);
  const schemaCatalog = pickSchema(catalog, schema);
  if (!schemaCatalog) throw new CrudError("Schema not found", 404);

  const virtualFks = await listVirtualFksForConnection(catalog.connectionId);
  const resolvedVirtualFks = await Promise.all(
    virtualFks.filter(bothEndsReadable(readable)).map(async (v) => {
      const from = await getConnection(v.fromConnection);
      const to = await getConnection(v.toConnection);
      if (!from || !to) return [];
      return [
        {
          ...v,
          fromConnectionName: from.name,
          fromConnectionEngine: from.engine,
          fromHasSchemas: supportsSchemas(from),
          toConnectionName: to.name,
          toConnectionEngine: to.engine,
          toHasSchemas: supportsSchemas(to),
        },
      ];
    }),
  );

  return {
    ...schemaCatalog,
    virtualFks: resolvedVirtualFks.flat(),
    tableOverrides: await listTableOverridesForConnection(catalog.connectionId),
    columnOverrides: await listColumnOverridesForConnection(catalog.connectionId),
  };
}
