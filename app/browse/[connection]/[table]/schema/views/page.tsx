"use client";

import { ViewSettingsEditor } from "./view-settings-editor";
import { useSchemaTab } from "../use-schema-tab";

export default function ViewsTab() {
  const { meta } = useSchemaTab();
  if (!meta) return null;

  return <ViewSettingsEditor meta={meta} />;
}
