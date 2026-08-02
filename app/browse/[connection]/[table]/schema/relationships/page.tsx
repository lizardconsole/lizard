"use client";

import { ForeignKeyLists } from "./fk-lists";
import { useSchemaTab } from "../use-schema-tab";

export default function RelationshipsTab() {
  const { meta, catalog, schemaMeta, connection } = useSchemaTab();
  if (!meta || !catalog || !schemaMeta) return null;

  // vfk.toConnection is a connection id — resolve it to a display name here,
  // where the catalog is at hand (vfk helpers stay catalog-free).
  const nameById = new Map(catalog.connections.map((c) => [c.connectionId, c.connectionName]));

  return (
    <ForeignKeyLists
      table={meta.table}
      schemaTables={schemaMeta.tables}
      virtualFks={meta.virtualFks}
      resolveConnectionName={(id) => nameById.get(id) ?? id}
      connection={connection}
    />
  );
}
