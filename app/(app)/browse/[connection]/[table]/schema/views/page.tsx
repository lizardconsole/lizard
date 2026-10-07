"use client";

import { usePermission } from "@/hooks/permission";
import { ViewSettingsEditor } from "./view-settings-editor";
import { useSchemaTab } from "../use-schema-tab";
import { useAuth } from "@/components/auth-context";
import { useRequireAccess } from "@/hooks/require-access";
import { tableHref } from "@/components/browse/use-schema-param";

export default function ViewsTab() {
  const { meta, connection, table, schema } = useSchemaTab();
  const { loading } = useAuth();
  const { canEdit } = usePermission();
  useRequireAccess(canEdit, {
    loading,
    fallback: tableHref({ connection, schema: meta?.schema ?? schema, table }),
  });

  if (!meta || !canEdit) return null;

  return <ViewSettingsEditor meta={meta} />;
}
