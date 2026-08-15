"use client";

// Shared plumbing for the schema tabs — react-query dedupes the fetch, so each
// tab resolving meta independently costs nothing.
import { useParams, usePathname } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useTableMeta } from "@/components/browse/use-table-meta";
import { invalidateConnections } from "@/components/connections/use-connections";
import { useSchemaParam } from "@/components/browse/use-schema-param";

export function useSchemaTab() {
  const params = useParams<{ connection: string; table: string }>();
  const schema = useSchemaParam();
  const pathname = usePathname();
  const { meta, connection, schemaMeta, isLoading } = useTableMeta(params.connection, schema, params.table);
  const qc = useQueryClient();

  return {
    connection: params.connection,
    table: params.table,
    schema,
    meta,
    connectionOption: connection,
    schemaMeta,
    isLoading,
    // Customization writes to the app's own metadata DB, so it stays available
    // on read-only connections — those only forbid writing to the data.
    edit: pathname.endsWith("/edit"),
    invalidate() {
      if (!meta) return;
      invalidateConnections(qc);
      qc.invalidateQueries({ queryKey: ["schema-meta", meta.connection] });
      qc.invalidateQueries({ queryKey: ["rows", meta.connection, meta.schema, meta.table.name] });
    },
  };
}
