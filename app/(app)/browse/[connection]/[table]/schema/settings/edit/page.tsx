"use client";

import { useRouter } from "next/navigation";
import { useSaveScope, useSchemaTab } from "../../hooks";
import { schemaHref, useConnectionOverrides } from "@/components/browse/hooks";
import { TableSettingsEditor } from "./table-settings-editor";

export default function SettingsEditTab() {
  const { meta, connection, table, invalidate, returnSearch } = useSchemaTab();
  const { overrides, current } = useConnectionOverrides(meta);
  const router = useRouter();
  const { scope, saveSchema } = useSaveScope(meta, connection);
  if (!meta || !overrides || !current) return null;

  return (
    <TableSettingsEditor
      meta={meta}
      tableOverrides={overrides.tables}
      scope={scope}
      saveSchema={saveSchema}
      onSaved={invalidate}
      onDone={() => router.replace(schemaHref({ connection, schema: meta.schema, table, tab: "settings", search: returnSearch }))}
    />
  );
}
