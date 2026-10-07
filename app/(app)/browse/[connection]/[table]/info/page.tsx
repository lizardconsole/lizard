"use client";

import type { ConnectionTableParams } from "@/lib/types/route";
import { useEffect } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useSchemaParam, schemaHref, type SchemaTab } from "@/components/browse/use-schema-param";

const TABS: Record<string, SchemaTab> = {
  columns: "columns",
  constraints: "constraints",
  relationships: "relationships",
  graph: "graph",
};

export default function LegacyInfoRedirect() {
  const params = useParams<ConnectionTableParams>();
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
