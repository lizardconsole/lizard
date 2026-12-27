"use client";

import { SAME_SCHEMA } from "@/lib/introspect/virtual-fk";
import { useSaveScope, useSchemaTab } from "../../hooks";
import { VirtualFkEditor } from "./virtual-fk-editor";

export default function RelationshipsEditTab() {
  const { meta, schemaMeta, connection, invalidate } = useSchemaTab();
  const { scope, saveSchema } = useSaveScope(meta, connection);
  if (!meta || !schemaMeta) return null;

  return (
    <>
      <p className="text-[12.5px] mb-3 text-muted-foreground">
        Link this table to another — composite keys, constant filters, case-insensitive matches. Powers reference labels and pickers, and
        records how the tables join.
      </p>
      <VirtualFkEditor
        meta={meta}
        fromSchema={saveSchema}
        fromTable={meta.table.name}
        defaultToSchema={scope === "pattern" ? SAME_SCHEMA : meta.schema}
        onSaved={invalidate}
      />
    </>
  );
}
