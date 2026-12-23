"use client";

import { useRouter } from "next/navigation";
import { useSaveScope, useSchemaTab } from "../../hooks";
import { schemaHref, useConnectionOverrides } from "@/components/browse/hooks";
import { ColumnOverridesEditor } from "./column-overrides-editor";

export default function ColumnsEditTab() {
  const { meta, detail, connection, table, invalidate, returnSearch } = useSchemaTab();
  const { overrides, current } = useConnectionOverrides(meta);
  const router = useRouter();
  const { scope, saveSchema } = useSaveScope(meta, connection);
  if (!meta || !detail || !overrides || !current) return null;

  return (
    <ColumnOverridesEditor
      meta={meta}
      detail={detail}
      columnOverrides={overrides.columns}
      scope={scope}
      saveSchema={saveSchema}
      onSaved={invalidate}
      onDone={() => router.replace(schemaHref({ connection, schema: meta.schema, table, tab: "columns", search: returnSearch }))}
    />
  );
}
