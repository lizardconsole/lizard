"use client";

import { ViewSettingsEditor } from "./view-settings-editor";
import { useSchemaTab } from "../use-schema-tab";
import { useAuth } from "@/components/auth-context";
import { useRequireAccess } from "@/hooks/use-require-access";
import { tableHref } from "@/components/browse/use-schema-param";

// Unlike the other schema tabs this one has no separate `/edit` route (the
// whole tab *is* the editor: built-in show/hide, inline count, per-view
// rename/hide/delete), so the layout's edit-route guard never covers it and
// it has to gate itself.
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
