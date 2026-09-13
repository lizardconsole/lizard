"use client";

import { ViewSettingsEditor } from "./view-settings-editor";
import { useSchemaTab } from "../use-schema-tab";
import { useAuth } from "@/components/auth-context";
import { useRequireAccess } from "@/hooks/use-require-access";
import { tableHref } from "@/components/browse/use-schema-param";

export default function ViewsTab() {
  const { meta, connection, table, schema } = useSchemaTab();
  const { isEditor, loading } = useAuth();
  useRequireAccess(isEditor, {
    loading,
    fallback: tableHref({ connection, schema: meta?.schema ?? schema, table }),
  });

  if (!meta || !isEditor) return null;

  return <ViewSettingsEditor meta={meta} />;
}
