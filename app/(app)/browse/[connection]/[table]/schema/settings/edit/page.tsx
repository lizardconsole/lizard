"use client";

import { useRouter } from "next/navigation";
import { useSaveScope, useSchemaTab } from "../../hooks";
import { schemaHref } from "@/components/browse/hooks";
import { TableSettingsEditor } from "./table-settings-editor";

export default function SettingsEditTab() {
  const { meta, schemaMeta, connection, table, invalidate, returnSearch } = useSchemaTab();
  const router = useRouter();
  const { scope, saveSchema } = useSaveScope(meta, schemaMeta, connection);
  if (!meta || !schemaMeta) return null;

  return (
    <TableSettingsEditor
      meta={meta}
      tableOverrides={schemaMeta.tableOverrides}
      scope={scope}
      saveSchema={saveSchema}
      onSaved={invalidate}
      onDone={() => router.replace(schemaHref({ connection, schema: meta.schema, table, tab: "settings", search: returnSearch }))}
    />
  );
}
