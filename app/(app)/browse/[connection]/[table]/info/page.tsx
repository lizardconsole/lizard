"use client";

import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSchemaParam, schemaHref, type SchemaTab } from "@/components/browse/use-schema-param";
import { useConnectionTableParams } from "../use-connection-table-params";

const TABS: Record<string, SchemaTab> = {
  columns: "columns",
  constraints: "constraints",
  relationships: "relationships",
  graph: "graph",
};

export default function LegacyInfoRedirect() {
  const params = useConnectionTableParams();
  const schema = useSchemaParam();
  const tab = useSearchParams().get("tab");
  const router = useRouter();

  useEffect(() => {
    router.replace(
      schemaHref({
        connection: params.connection,
        schema,
        table: params.table,
        tab: (tab && TABS[tab]) || "columns",
      }),
    );
  }, [router, params.connection, params.table, schema, tab]);

  return null;
}
