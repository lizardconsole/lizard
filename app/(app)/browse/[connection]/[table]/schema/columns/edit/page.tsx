"use client";

import { useRouter } from "next/navigation";
import { useSaveScope, useSchemaTab } from "../../hooks";
import { schemaHref } from "@/components/browse/hooks";
import { ColumnOverridesEditor } from "./column-overrides-editor";

export default function ColumnsEditTab() {
  const { meta, schemaMeta, connection, table, invalidate, returnSearch } = useSchemaTab();
  const router = useRouter();
  const { scope, saveSchema } = useSaveScope(meta, schemaMeta, connection);
  if (!meta || !schemaMeta) return null;

  return (
    <ColumnOverridesEditor
      meta={meta}
      columnOverrides={schemaMeta.columnOverrides}
      scope={scope}
      saveSchema={saveSchema}
      onSaved={invalidate}
      onDone={() => router.replace(schemaHref({ connection, schema: meta.schema, table, tab: "columns", search: returnSearch }))}
    />
  );
}
