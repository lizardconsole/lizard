import type { CatalogColumn, QueryResultColumn } from "@/lib/types";
import type { ColumnMeta } from "@/components/browse/use-table-meta";

const NUMERIC_TYPE = /^(tinyint|smallint|mediumint|int|integer|bigint|hugeint|ubigint|uinteger|year|real|float|double|decimal|numeric)\b/i;
const TIMESTAMP_TYPE = /^(datetime|timestamp)/i;

export function udtForResultType(type: string): string {
  const t = type.trim().toLowerCase();
  if (t === "boolean" || t === "bool") return "bool";
  if (t === "date") return "date";
  if (TIMESTAMP_TYPE.test(t)) return "timestamptz";
  if (NUMERIC_TYPE.test(t)) return "numeric";
  return "text";
}

export function resultColumnMeta(columns: QueryResultColumn[]): ColumnMeta[] {
  return columns.map((c) => {
    const col: CatalogColumn = {
      name: c.name,
      dataType: c.type,
      udtName: udtForResultType(c.type),
      nullable: true,
      hasDefault: false,
      numeric: null,
      label: null,
      widget: "text",
      hidden: false,
      hiddenInGrid: false,
      showOnCard: false,
      readonly: true,
      redacted: false,
      help: null,
      options: null,
      required: false,
    };
    return { ...col, col, label: c.name, ref: null };
  });
}
