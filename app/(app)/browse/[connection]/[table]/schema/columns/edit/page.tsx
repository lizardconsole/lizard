"use client";

import { useRouter } from "next/navigation";
import { useSaveScope } from "../../use-save-scope";
import { schemaHref } from "@/components/browse/use-schema-param";
import { ColumnOverridesEditor } from "./column-overrides-editor";
import { useSchemaTab } from "../../use-schema-tab";

export default function ColumnsEditTab() {
  const { meta, schemaMeta, connection, table, invalidate } = useSchemaTab();
  const router = useRouter();
  // Hooks run before the meta guard, so useSaveScope tolerates a missing meta —
  // it reads the URL and the already-cached catalog, never the table itself.
  const { scope, saveSchema } = useSaveScope(meta, schemaMeta, connection);
  if (!meta || !schemaMeta) return null;

  return (
    <ColumnOverridesEditor
      meta={meta}
      columnOverrides={schemaMeta.columnOverrides}
      scope={scope}
      saveSchema={saveSchema}
      onSaved={invalidate}
      // `replace`, so Back doesn't bounce straight into the editor again.
      onDone={() => router.replace(schemaHref({ connection, schema: meta.schema, table, tab: "columns" }))}
    />
  );
}
