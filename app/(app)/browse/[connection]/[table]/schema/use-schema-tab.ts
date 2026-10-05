"use client";

import type { ConnectionTableParams } from "@/lib/types/route";
import { useParams, usePathname, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useTableMeta } from "@/components/browse/use-table-meta";
import { invalidateConnections } from "@/components/connections/use-connections";
import { useSchemaParam } from "@/components/browse/use-schema-param";
import { invalidateRows } from "@/components/browse/data-queries";

export function withoutVfk(searchParams: URLSearchParams): URLSearchParams {
  const q = new URLSearchParams(searchParams);
  q.delete("vfk");
  return q;
}

export function useSchemaTab() {
  const params = useParams<ConnectionTableParams>();
  const schema = useSchemaParam();
  const pathname = usePathname();
  const searchParams = useSearchParams();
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
    edit: pathname.endsWith("/edit"),
    returnSearch: withoutVfk(searchParams),
    invalidate() {
      if (!meta) return;
      invalidateConnections(qc);
      qc.invalidateQueries({ queryKey: ["schema-meta", meta.connection] });
      invalidateRows(qc, { connection: meta.connection, schema: meta.schema, table: meta.table.name });
    },
  };
}
