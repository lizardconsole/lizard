"use client";

import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useSchemaParam, schemaHref, type SchemaTab } from "@/components/browse/use-schema-param";
import { useConnectionTableParams } from "../use-connection-table-params";

const TABS: Record<string, SchemaTab> = {
  settings: "settings",
  grid: "settings",
  columns: "columns",
  relationships: "relationships",
  views: "views",
};

export default function LegacyCustomizeRedirect() {
  const params = useConnectionTableParams();
  const schema = useSchemaParam();
  const tab = useSearchParams().get("tab");
  const router = useRouter();

  useEffect(() => {
    const target = (tab && TABS[tab]) || "settings";
    router.replace(
      schemaHref({
        connection: params.connection,
        schema,
        table: params.table,
        tab: target,
        edit: target !== "views",
      }),
    );
  }, [router, params.connection, params.table, schema, tab]);

  return null;
}
