"use client";

import { ForeignKeyLists } from "./fk-lists";
import { schemaHref } from "@/components/browse/use-schema-param";
import { useSchemaTab } from "../use-schema-tab";

export default function RelationshipsTab() {
  const { meta, schemaMeta, connection, table } = useSchemaTab();
  if (!meta || !schemaMeta) return null;

  // Both ends arrive name-resolved from the server.
  const nameById = new Map(
    schemaMeta.virtualFks.flatMap((v) => [
      [v.fromConnection, v.fromConnectionName],
      [v.toConnection, v.toConnectionName],
    ]),
  );

  return (
    <ForeignKeyLists
      table={meta.table}
      schemaTables={schemaMeta.tables}
      virtualFks={meta.virtualFks}
      allVirtualFks={schemaMeta.virtualFks}
      connectionId={meta.connectionId}
      resolveConnectionName={(id) => nameById.get(id) ?? id}
      connection={connection}
      addHref={schemaHref({ connection, schema: meta.schema, table, tab: "relationships", edit: true })}
    />
  );
}
