"use client";

import { ForeignKeyLists } from "./fk-lists";
import { schemaHref } from "@/components/browse/hooks";
import { useConnectionNames } from "@/components/connections/hooks";
import { useSchemaTab, useTableVirtualFks } from "../hooks";

export default function RelationshipsTab() {
  const { meta, connection, table } = useSchemaTab();
  const virtualFks = useTableVirtualFks(meta);
  const names = useConnectionNames(virtualFks.map((v) => v.toConnection));
  if (!meta) return null;

  return (
    <ForeignKeyLists
      table={meta.table}
      schema={meta.schema}
      relations={meta.relations}
      virtualFks={virtualFks}
      connectionId={meta.connectionId}
      resolveConnectionName={(id) => names.get(id) ?? id}
      connection={connection}
      addHref={schemaHref({ connection, schema: meta.schema, table, tab: "relationships", edit: true })}
    />
  );
}
