"use client";

import { SAME_SCHEMA } from "@/lib/introspect/virtual-fk";
import { useSaveScope } from "../../use-save-scope";
import { VirtualFkEditor } from "./virtual-fk-editor";
import { useSchemaTab } from "../../use-schema-tab";

export default function RelationshipsEditTab() {
  const { meta, catalog, schemaMeta, connection, invalidate } = useSchemaTab();
  const { scope, saveSchema } = useSaveScope(meta, schemaMeta, connection);
  if (!meta || !catalog || !schemaMeta) return null;

  return (
    <>
      <p className="text-[12.5px] mb-3" style={{ color: "var(--muted-foreground)" }}>
        Link this table to another — composite keys, constant filters, case-insensitive matches. Powers reference
        labels/pickers and tells the AI how to join.
      </p>
      <VirtualFkEditor
        meta={meta}
        catalog={catalog}
        schemaTables={schemaMeta.tables}
        allVirtualFks={schemaMeta.virtualFks}
        fromSchema={saveSchema}
        fromTable={meta.table.name}
        // In pattern scope the target resolves per row, so it can't be pinned
        // to the schema that happens to be open.
        defaultToSchema={scope === "pattern" ? SAME_SCHEMA : meta.resolvedSchema}
        onSaved={invalidate}
      />
    </>
  );
}
