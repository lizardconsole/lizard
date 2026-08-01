"use client";

import { ColumnCards } from "./column-cards";
import { useSchemaTab } from "../use-schema-tab";

export default function ColumnsTab() {
  const { meta } = useSchemaTab();
  if (!meta) return null; // layout renders the loading / not-found state

  return (
    <ColumnCards
      columns={meta.columns}
      primaryKey={meta.table.primaryKey}
      uniqueConstraints={meta.table.uniqueConstraints}
    />
  );
}
