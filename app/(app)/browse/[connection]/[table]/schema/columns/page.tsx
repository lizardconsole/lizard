"use client";

import { ColumnCards } from "./column-cards";
import { useSchemaTab } from "../hooks";

export default function ColumnsTab() {
  const { meta, detail } = useSchemaTab();
  if (!meta || !detail) return null;

  return <ColumnCards columns={meta.columns} table={detail} primaryKey={meta.table.primaryKey} />;
}
