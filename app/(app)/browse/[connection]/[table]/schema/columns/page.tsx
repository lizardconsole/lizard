"use client";

import { ColumnCards } from "./column-cards";
import { useSchemaTab } from "../use-schema-tab";

export default function ColumnsTab() {
  const { meta } = useSchemaTab();
  if (!meta) return null;

  return (
    <ColumnCards
      columns={meta.columns}
      primaryKey={meta.table.primaryKey}
      uniqueConstraints={meta.table.uniqueConstraints}
    />
  );
}
